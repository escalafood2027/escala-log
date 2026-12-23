# Escala Log nas lojas de aplicativo (Android e iOS)

O projeto já está preparado com **Capacitor**: o mesmo código do site vira
app de celular, sem refazer o sistema. O build web continua igual.

- **appId (identificador nas lojas):** `com.escalafood.escalalog`
- **Nome do app:** Escala Log
- Projetos nativos: `android/` e `ios/` (gerados com `npx cap add`)
- Ícone e tela de abertura gerados do logo existente (`public/icon.svg` →
  `resources/icon.png` / `resources/splash.png`, via `@capacitor/assets`)
- Plugins: push (`@capacitor/push-notifications`), GPS
  (`@capacitor/geolocation`), splash e status bar. Na web tudo isso é
  no-op — ver `src/lib/native.ts`.

## Comandos do dia a dia

```bash
npm run cap:sync     # build web + sincroniza android/ e ios/
npm run cap:android  # abre o projeto no Android Studio
npm run cap:ios      # abre o projeto no Xcode (precisa de um Mac)
```

Sempre que mudar o código web, rode `npm run cap:sync` antes de gerar o
pacote da loja. Para regenerar ícone/splash a partir de `resources/`:
`npx capacitor-assets generate --android --ios`.

## O que já funciona no app

- Login de entregador, estabelecimento e admin (mesmas telas do site).
- GPS do entregador pelo plugin nativo, **só online e com consentimento**
  (mesmo fluxo de consentimento que já existia; ao ficar offline ou
  revogar, o rastreio para na hora).
- Permissão de notificação pedida quando o entregador fica online
  (contexto: receber ofertas de corrida). O token do aparelho fica salvo
  no celular, pronto para ser enviado ao servidor.

## O que ainda falta (depende do Pedro)

### 1. Contas de desenvolvedor
- **Apple Developer Program: US$ 99/ano** — necessário para publicar na
  App Store e para as credenciais de push do iPhone (APNs).
- **Google Play Console: US$ 25 (pagamento único)** — necessário para
  publicar no Android e para o Firebase (FCM).
- Conta pessoal nova no Google Play precisa de **teste fechado com pelo
  menos 12 testadores por 14 dias** antes de liberar para o público.
  Crie a conta cedo e já recrute os testadores (entregadores/equipe).

### 2. Push de verdade (APNs + FCM)
Hoje o app pede permissão e guarda o token, mas **nenhuma notificação é
enviada** até existirem as credenciais:
- **Android (FCM):** criar projeto no Firebase, baixar o
  `google-services.json` e colocar em `android/app/`.
- **iOS (APNs):** na conta Apple Developer, criar a chave APNs (.p8) e
  ativar a capability *Push Notifications* no Xcode.
- Depois disso, falta a parte do servidor: guardar o token de cada
  entregador no banco e disparar o push quando uma oferta for criada
  (Edge Function no Supabase). As chaves ficam só no servidor.

### 3. Localização em segundo plano (decisão + justificativa)
Hoje o GPS funciona com o app aberto/online. Para rastrear com o app
fechado ou a tela bloqueada (o padrão em app de entrega), as lojas
exigem justificativa:
- **Google Play:** declarar `ACCESS_BACKGROUND_LOCATION` no
  `AndroidManifest.xml`, preencher o formulário de localização em
  segundo plano na Play Console e gravar um vídeo mostrando o uso
  (entregador online recebendo corrida e sendo acompanhado).
- **Apple:** ativar *Background Modes → Location updates* no Xcode e
  explicar na revisão que o rastreio só acontece com o entregador
  online e com consentimento, parando ao ficar offline.
- Sem isso, o app ainda publica — só perde o rastreio com a tela
  apagada. Recomendação: publicar primeiro assim e pedir o segundo
  plano na sequência, com o vídeo pronto.

### 4. Exigências das lojas (conteúdo)
- **Política de privacidade pública** (URL acessível): o que é coletado
  (localização do entregador online, dados de cadastro, entregas),
  para quê, e como excluir. Obrigatória nas duas lojas.
- **Exclusão de conta dentro do app** (Apple exige; Google também pede
  caminho de exclusão): tela/botão para o usuário apagar a própria
  conta e os dados. Ainda precisa ser construída.
- Ficha da loja: descrição, capturas de tela (celular; no iOS também
  iPad se for liberado), ícone 512×512 (já gerado), categoria
  (ex.: Negócios/Comida e bebida), classificação etária e formulário
  de segurança de dados (Play) / privacidade (App Store).
- A Apple rejeita app que é só um site disfarçado (diretriz 4.2): push
  de oferta, GPS nativo, splash e status bar já ajudam a mostrar que é
  app de verdade. Na revisão, fornecer login de teste (entregador e
  estabelecimento) para o revisor conseguir entrar.

### 5. Assinatura e envio
- **Android:** gerar a chave de assinatura (keystore) no Android Studio,
  guardar o arquivo e as senhas em lugar seguro (**nunca** no Git — já
  está no `.gitignore`), gerar o `.aab` e enviar na Play Console.
- **iOS:** precisa de um Mac com Xcode (ou serviço de build na nuvem,
  ex.: Codemagic) para arquivar e enviar ao App Store Connect/TestFlight.
- Versão: subir `version` no `package.json` e o versionCode/build
  nativo a cada envio.

## Ordem sugerida

1. Criar as contas Apple (US$ 99/ano) e Google Play (US$ 25) e começar o
   teste fechado do Google (12 testadores / 14 dias) o quanto antes.
2. Publicar a política de privacidade e construir a exclusão de conta.
3. Configurar Firebase (Android) e APNs (iOS) + envio de push no servidor.
4. Gerar os pacotes, testar em aparelho real (login, ficar online,
   receber oferta, GPS) e enviar para revisão.
5. Depois de aprovado, pedir localização em segundo plano com a
   justificativa e o vídeo.
