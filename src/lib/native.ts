/**
 * Camada nativa (Capacitor) — app de celular (Android/iOS).
 *
 * Tudo aqui é protegido por `Capacitor.isNativePlatform()`: na web as
 * funções viram no-op (ou caem para as APIs do navegador), então o build
 * web continua funcionando exatamente como antes.
 *
 * Regras de privacidade que este módulo respeita:
 * - Localização: só é lida com o entregador ONLINE e com consentimento
 *   explícito (o mesmo fluxo de consentimento já existente no DriverApp).
 *   Quem chama `watchDriverPosition` é o GpsTracker, que já garante isso;
 *   ao ficar offline/revogar, o cleanup para o watcher imediatamente.
 * - Push: só pede permissão quando o entregador fica online (contexto
 *   claro: receber ofertas de corrida). O token é guardado localmente por
 *   enquanto; o envio real depende das credenciais APNs/FCM do Pedro
 *   (ver docs/app-lojas.md).
 */
import { Capacitor } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import { PushNotifications } from '@capacitor/push-notifications'
import { SplashScreen } from '@capacitor/splash-screen'
import { StatusBar, Style } from '@capacitor/status-bar'

export const isNative = () => Capacitor.isNativePlatform()
export const nativePlatform = () => Capacitor.getPlatform() // 'android' | 'ios' | 'web'

/** Inicialização visual do app nativo (status bar + splash). No-op na web. */
export async function initNativeShell() {
  if (!isNative()) return
  try {
    await StatusBar.setStyle({ style: Style.Dark })
    await StatusBar.setBackgroundColor({ color: '#171717' })
  } catch { /* plugin indisponível: segue sem */ }
  try {
    await SplashScreen.hide()
  } catch { /* idem */ }
}

// ------------------------------------------------------------------ push
const PUSH_TOKEN_KEY = 'escalalog:push-token'
let pushListenersReady = false

export function getStoredPushToken(): string | null {
  try { return localStorage.getItem(PUSH_TOKEN_KEY) } catch { return null }
}

/**
 * Pede permissão de notificação e registra o aparelho para push.
 * Chamar apenas com contexto (entregador ficou online). Na web, no-op.
 * Retorna o token quando disponível (também fica salvo localmente para
 * ser enviado ao servidor quando as credenciais APNs/FCM existirem).
 */
export async function registerPushNotifications(): Promise<string | null> {
  if (!isNative()) return null
  try {
    let perm = await PushNotifications.checkPermissions()
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      perm = await PushNotifications.requestPermissions()
    }
    if (perm.receive !== 'granted') return null

    if (!pushListenersReady) {
      pushListenersReady = true
      await PushNotifications.addListener('registration', (token) => {
        try { localStorage.setItem(PUSH_TOKEN_KEY, token.value) } catch { /* ignore */ }
      })
      await PushNotifications.addListener('registrationError', () => {
        /* Sem credenciais APNs/FCM configuradas o registro falha aqui;
           o app continua funcionando sem push (ver docs/app-lojas.md). */
      })
      await PushNotifications.addListener('pushNotificationReceived', () => {
        /* Oferta recebida com o app aberto: a tela já atualiza via realtime. */
      })
      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const url = (action.notification.data as any)?.url as string | undefined
        if (url && url.startsWith('/')) window.location.assign(url)
      })
    }
    await PushNotifications.register()
    return getStoredPushToken()
  } catch {
    return null
  }
}

// ------------------------------------------------------------------ GPS
export interface PositionWatch {
  stop: () => void
}

/**
 * Observa a posição do entregador.
 * - App nativo: usa o plugin @capacitor/geolocation (pede permissão do
 *   sistema; a justificativa de uso fica nas strings nativas — ver
 *   docs/app-lojas.md sobre localização em segundo plano).
 * - Web: usa navigator.geolocation, como antes.
 * Quem chama garante online + consentimento; `stop()` encerra na hora.
 */
export function watchDriverPosition(
  onPosition: (lat: number, lng: number) => void,
  onError: (message: string) => void,
): PositionWatch {
  if (isNative()) {
    let watchId: string | null = null
    let stopped = false
    ;(async () => {
      try {
        let perm = await Geolocation.checkPermissions()
        if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
          perm = await Geolocation.requestPermissions({ permissions: ['location'] })
        }
        if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
          onError('Localização bloqueada. Permita o acesso à localização nas configurações do celular para receber corridas.')
          return
        }
        if (stopped) return
        watchId = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
          (pos, err) => {
            if (err || !pos) {
              onError('Não foi possível obter sua localização. Verifique se o GPS está ligado.')
              return
            }
            onPosition(pos.coords.latitude, pos.coords.longitude)
          },
        )
        if (stopped && watchId) await Geolocation.clearWatch({ id: watchId })
      } catch {
        onError('Não foi possível obter sua localização. Verifique se o GPS está ligado.')
      }
    })()
    return {
      stop: () => {
        stopped = true
        if (watchId) Geolocation.clearWatch({ id: watchId }).catch(() => {})
      },
    }
  }

  // Web (comportamento anterior, sem mudança)
  if (!('geolocation' in navigator)) {
    onError('Este aparelho não oferece localização. Use o app em um celular com GPS.')
    return { stop: () => {} }
  }
  const id = navigator.geolocation.watchPosition(
    (pos) => onPosition(pos.coords.latitude, pos.coords.longitude),
    (e) =>
      onError(
        e.code === e.PERMISSION_DENIED
          ? 'Localização bloqueada. Permita o acesso à localização nas configurações do navegador para receber corridas.'
          : 'Não foi possível obter sua localização. Verifique se o GPS está ligado.',
      ),
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  )
  return { stop: () => navigator.geolocation.clearWatch(id) }
}
