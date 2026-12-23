/**
 * Cliente Supabase para o modo produção.
 * Com VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY definidos, `supabase` fica disponível
 * para substituir as funções de src/lib/store.ts pelas tabelas/RPCs do schema:
 *
 *   acceptDelivery   → supabase.rpc('accept_delivery', { p_delivery_id })
 *   advanceDelivery  → supabase.rpc('advance_delivery', { p_delivery_id, p_code, p_lat, p_lng })
 *   requestPayout    → supabase.rpc('request_payout', { p_amount })
 *   tracking público → supabase.rpc('get_tracking', { p_token })
 *   realtime         → supabase.channel('deliveries').on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries' }, cb)
 *   documentos       → supabase.storage.from('driver-docs').upload(`${uid}/cnh.jpg`, file)
 */
import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabase =
  url && key
    ? createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storageKey: 'escalalog-auth',
        },
      })
    : null
export const isDemo = !supabase
