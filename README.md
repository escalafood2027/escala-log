# Escala Log

**Conectando negócios. Movimentando entregas.**

Plataforma de logística sob demanda que conecta estabelecimentos (restaurantes, hamburguerias, pizzarias, marmitarias, padarias, mercados) a entregadores parceiros. O estabelecimento vende pelos próprios canais e usa a Escala Log só para as entregas. A receita vem de uma comissão sobre cada entrega concluída.

## Rodar

```powershell
npm install
npm run dev
```

Abra http://localhost:5173.

| Rota | Ambiente | Login demo |
|---|---|---|
| `/` | Landing page institucional | — |
| `/entregador` | **Escala Log Driver** (mobile) | `carlos@demo.com` / `123456` (aprovado) · `joao@demo.com` (em análise) |
| `/estabelecimento` | **Escala Log Business** (mobile) | `burger@demo.com` / `123456` (aprovado) · `pizza@demo.com` (em análise) |
| `/admin` | **Escala Log Admin** (desktop) | `admin@escalalog.com` / `admin123` |
| `/rastreio/:token` | Rastreamento público do consumidor | — |

**Como testar o fluxo completo:** abra o Business e o Driver em abas diferentes. No Driver, fique **Online**. No Business, solicite uma entrega. A oferta aparece na hora para o entregador, com prazo para responder. Aceite, avance as etapas e confirme com o código de segurança que aparece no link de rastreamento. O admin acompanha tudo no mapa ao vivo.

## Modo demo × Supabase

O app escolhe o modo sozinho:

- **Sem `.env`** → **modo demo**. Os dados ficam no navegador (`localStorage`) e são sincronizados entre abas. O GPS do entregador é simulado. Os logins de teste acima só existem aqui.
- **Com `.env`** → **Supabase**. Login real (Supabase Auth), dados no Postgres, atualização ao vivo (Realtime) e documentos no Storage.

### Ligar ao Supabase (passo a passo)

1. Crie um projeto em [supabase.com](https://supabase.com) e espere ele terminar de subir.
2. Abra **SQL Editor → New query**, cole todo o arquivo `supabase/migrations/0001_escala_log.sql` e clique em **Run**.
3. Em **Authentication → Sign In / Providers → Email**, desative **Confirm email** durante os testes. Com a confirmação ligada, o entregador cria a conta mas só consegue enviar os documentos depois de confirmar o e-mail.
4. Crie o administrador: em **Authentication → Users → Add user**, crie o usuário com e-mail e senha. Depois rode `supabase/seed_admin.sql` no SQL Editor, trocando o e-mail no arquivo.
5. Em **Project Settings → API**, copie a **Project URL** e a chave **anon public**. Copie `.env.example` para `.env` e preencha:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
6. Reinicie o `npm run dev`.

Para testar o fluxo, cadastre um estabelecimento e um entregador pelas próprias telas e aprove os dois no `/admin`. Cada navegador guarda **uma** sessão do Supabase. Para ver loja e entregador ao mesmo tempo, use dois navegadores, ou uma janela normal e uma anônima.

**GPS do entregador:** no modo Supabase, a posição vem do GPS do aparelho. O app pede permissão ao ficar online e envia a posição no máximo a cada 4 s, só quando o entregador se moveu 15 m (ou a cada 30 s se estiver parado). O navegador só libera o GPS em **HTTPS** ou em `localhost`. Para testar no celular, publique o app (Vercel, Netlify) ou use um túnel HTTPS. Pelo IP da rede local (`http://192.168...`) a localização fica bloqueada.

> A chave **anon** pode ficar no front-end: quem protege os dados é o RLS. A chave **service_role** nunca deve ir para o `.env` do app.

### Regras garantidas no banco

Tudo o que mexe com dinheiro ou com o estado de uma entrega passa por funções no servidor. O navegador nunca define preço, status ou saldo.

- **Preço calculado no servidor** (`create_delivery`): a partir da distância e das configurações do admin.
- **Aceite atômico** (`accept_delivery`): dois entregadores nunca pegam a mesma corrida.
- **Etapas validadas** (`advance_delivery`): só o entregador da corrida avança, e na ordem certa. A conclusão exige o código de segurança e gera o crédito na carteira.
- **Código de segurança protegido**: fica numa tabela que o entregador não consegue ler. A loja recebe o código por `delivery_security_code` e o cliente pelo link de rastreamento.
- **Repasse Pix** (`request_payout` / `process_payout`): valida saldo e valor mínimo e impede saque duplo. Se o admin recusar, o valor é estornado.
- **Rastreamento público** (`get_tracking`, `rate_delivery`): o consumidor sem login vê só o necessário e avalia uma única vez.
- **Ninguém se promove**: gatilhos impedem que um usuário vire admin, se autoaprove ou altere a própria nota.
- **RLS por perfil**: cada um vê apenas o que lhe diz respeito. A loja só vê o entregador depois que ele aceita a corrida dela.

### Testar o banco

```powershell
npm run test:db
```

O comando roda o schema num Postgres em memória (PGlite) e verifica 32 regras de segurança e de negócio, sem precisar de um projeto Supabase.

## Estrutura

```
src/
  lib/        types, store (ações; modo demo), remote (Supabase), utils, supabase (cliente)
  components/ ui, MapView (Leaflet + OpenStreetMap)
  pages/      Landing, Entrar, Tracking
    driver/   DriverAuth (cadastro em 4 etapas), DriverApp (início, oferta, corrida, carteira, perfil)
    business/ BusinessApp (nova entrega, lista, detalhe, relatório)
    admin/    AdminApp (visão geral, entregas, entregadores, estabelecimentos, repasses, ocorrências, interessados, configurações)
supabase/migrations/0001_escala_log.sql   schema completo (rodar no SQL Editor)
supabase/seed_admin.sql                   cria o primeiro admin
supabase/tests/db.test.mjs                testes de segurança do banco (npm run test:db)
public/       manifest + service worker (PWA instalável)
```

## Próximos passos sugeridos

- Despacho de ofertas no servidor: uma Edge Function que escolhe os entregadores mais próximos e expira ofertas.
- Integrar um provedor de Pix para pagar os repasses automaticamente.
- Rotas reais e tempo estimado, com Mapbox ou Google Directions.
- Empacotar o app como Android e iOS com Capacitor.
