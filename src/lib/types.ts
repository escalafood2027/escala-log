// Tipos espelhando o schema em supabase/migrations/0001_escala_log.sql (camelCase no front).

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'blocked'
export type VehicleType = 'moto' | 'bike' | 'carro' | 'a_pe'
export type DeliveryStatus =
  | 'searching'
  | 'accepted'
  | 'to_pickup'
  | 'at_pickup'
  | 'picked_up'
  | 'to_dropoff'
  | 'at_dropoff'
  | 'delivered'
  | 'canceled'

export interface Settings {
  commissionPct: number
  baseFee: number
  perKmFee: number
  offerTimeoutSeconds: number
  pendingHoldHours: number
  minPayout: number
  /** Custo estimado por mensagem enviada ao cliente (WhatsApp/SMS). */
  messageCostPerSend?: number
  /** Custo estimado de mapas/geocodificação por entrega. */
  mapsCostPerDelivery?: number
  /** Custo estimado por interpretação de pedido via IA. */
  aiCostPerParse?: number
  /** Base pública para links de rastreamento nas mensagens (ex.: https://app.exemplo.com). */
  publicBaseUrl?: string
}

export interface DriverDoc {
  type: 'cnh' | 'rg' | 'crlv' | 'comprovante_residencia' | 'selfie' | 'outro'
  name: string
  dataUrl?: string // demo: miniatura; Supabase: URL assinada do bucket privado "driver-docs"
  file?: File // arquivo original, enviado ao Storage no cadastro
}

export interface Driver {
  id: string
  fullName: string
  cpf: string
  birthDate: string
  phone: string
  email: string
  password: string // DEMO apenas. No Supabase, a senha fica no Supabase Auth.
  photo?: string
  city: string
  state: string
  address: string
  vehicle: VehicleType
  plate?: string
  pixKeyType: 'cpf' | 'email' | 'telefone' | 'aleatoria'
  pixKey: string
  documents: DriverDoc[]
  status: ApprovalStatus
  rejectionNote?: string
  isOnline: boolean
  lat?: number
  lng?: number
  /** Consentimento explícito para compartilhar localização em tempo real. */
  locationConsent?: boolean
  locationConsentAt?: number
  ratingAvg: number
  ratingCount: number
  createdAt: number
}

export interface Business {
  id: string
  name: string
  ownerName: string
  email: string
  password: string // DEMO apenas
  phone: string
  cnpj?: string
  category: string
  address: string
  city: string
  state: string
  lat: number
  lng: number
  status: ApprovalStatus
  createdAt: number
}

export interface DeliveryEvent {
  status: DeliveryStatus
  at: number
  /** Subtipo do evento (ex.: 'offered', 'no_driver', 'delay'). Ausente em eventos legados. */
  kind?: string
  note?: string
}

/** Tipos de notificação automática enviada ao cliente final. */
export type NotificationKind = 'to_store' | 'out_for_delivery' | 'arriving' | 'delivered' | 'delay'

export interface CustomerNotification {
  id: string
  deliveryId: string
  kind: NotificationKind | (string & {})
  channel?: string
  /** Telefone/destinatário, quando conhecido. */
  to?: string
  body?: string
  /** 'test' = registrada em modo demo, sem envio real. */
  status: 'queued' | 'sent' | 'failed' | 'test' | (string & {})
  cost?: number
  error?: string
  createdAt: number
  sentAt?: number
}

export interface AdminAlert {
  id: string
  deliveryId?: string
  kind: string
  message: string
  resolved: boolean
  createdAt: number
  resolvedAt?: number
}

/** Pedido interpretado a partir de uma mensagem de texto (parser local ou Edge Function). */
export interface ParsedOrder {
  customerName: string
  customerPhone: string
  address: string
  complement: string
  notes: string
  /** Campos obrigatórios não encontrados: subconjunto de ['customerName', 'customerPhone', 'address']. */
  missing: string[]
  source: 'local' | 'ai' | 'edge'
}

export interface Delivery {
  id: string
  code: string
  businessId: string
  driverId?: string
  status: DeliveryStatus
  customerName: string
  customerPhone?: string
  dropoffAddress: string
  dropoffLat: number
  dropoffLng: number
  notes?: string
  orderValue?: number
  paymentNote?: string
  distanceKm: number
  etaMinutes: number
  priceTotal: number
  platformFee: number
  driverPayout: number
  securityCode: string
  trackingToken: string
  declinedBy: string[] // ids de entregadores que recusaram
  events: DeliveryEvent[]
  createdAt: number
  deliveredAt?: number
  canceledAt?: number
  cancelReason?: string
  driverRating?: number
  // --- despacho / ETA / custos (migration 0002; opcionais p/ compatibilidade) ---
  offeredAt?: number
  acceptedAt?: number
  arrivedPickupAt?: number
  pickedUpAt?: number
  arrivedDropoffAt?: number
  etaEarliestAt?: number
  etaLatestAt?: number
  promisedAt?: number
  atRisk?: boolean
  delayMinutes?: number
  /** Entregador que detém a oferta atual (despacho direcionado). */
  currentOfferDriverId?: string
  offerExpiresAt?: number
  offerScore?: number
  messageCost?: number
  mapsCost?: number
  aiCost?: number
  notifications?: CustomerNotification[]
}

export interface Occurrence {
  id: string
  deliveryId: string
  driverId: string
  kind: 'cliente_ausente' | 'endereco_errado' | 'pedido_danificado' | 'acidente' | 'atraso_coleta' | 'outro'
  description: string
  resolved: boolean
  createdAt: number
}

export interface WalletTx {
  id: string
  driverId: string
  deliveryId?: string
  type: 'delivery_credit' | 'payout' | 'adjustment'
  amount: number
  availableAt: number
  description: string
  createdAt: number
}

export interface Payout {
  id: string
  driverId: string
  amount: number
  pixKey: string
  status: 'requested' | 'paid' | 'rejected'
  createdAt: number
  processedAt?: number
}

export interface Lead {
  id: string
  kind: 'business' | 'driver' | 'contato'
  name: string
  phone?: string
  email?: string
  city?: string
  message?: string
  createdAt: number
}

export interface City {
  name: string
  state: string
  active: boolean
}

export interface Db {
  version: number
  settings: Settings
  drivers: Driver[]
  businesses: Business[]
  deliveries: Delivery[]
  occurrences: Occurrence[]
  wallet: WalletTx[]
  payouts: Payout[]
  leads: Lead[]
  cities: City[]
  /** Opcionais p/ não quebrar telas/dados antigos; seed e load() sempre preenchem. */
  adminAlerts?: AdminAlert[]
  notificationLogs?: CustomerNotification[]
}

export interface Session {
  loading?: boolean
  driverId?: string
  businessId?: string
  admin?: boolean
}
