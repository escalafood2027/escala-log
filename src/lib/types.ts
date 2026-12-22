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
}

export interface Session {
  loading?: boolean
  driverId?: string
  businessId?: string
  admin?: boolean
}
