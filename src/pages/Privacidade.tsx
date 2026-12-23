import { Link } from 'react-router-dom'
import { Logo } from '../components/ui'

/**
 * Política de privacidade pública (rota /privacidade, sem login).
 * É a URL informada nas fichas da App Store e do Google Play — precisa
 * estar acessível na web pública, sem autenticação.
 *
 * ⚠️ ANTES DE PUBLICAR: preencher o contato abaixo (único marcador
 * pendente). Não inventamos CNPJ, endereço nem e-mail.
 */
export const CONTATO_PRIVACIDADE = '[A DEFINIR: e-mail de contato do responsável pelos dados]'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-neutral-700">{children}</div>
    </section>
  )
}

function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  )
}

export default function Privacidade() {
  return (
    <div className="min-h-full bg-white">
      <header className="border-b border-neutral-100">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
          <Logo size="sm" />
          <Link to="/entrar" className="text-sm font-semibold text-brand-600 hover:text-brand-500">
            Entrar
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-16 pt-8">
        <h1 className="text-3xl font-extrabold">Política de privacidade</h1>
        <p className="mt-2 text-sm text-neutral-500">Escala Log · Última atualização: 22 de dezembro de 2026</p>

        <p className="mt-6 text-[15px] leading-relaxed text-neutral-700">
          O Escala Log é uma plataforma de entregas sob demanda que conecta estabelecimentos,
          entregadores parceiros e os clientes finais dessas entregas. Esta política explica, em
          linguagem simples, quais dados pessoais coletamos, para quê, com quem eles são
          compartilhados, por quanto tempo ficam guardados e como você exerce seus direitos —
          incluindo excluir sua conta e seus dados — conforme a Lei Geral de Proteção de Dados
          (LGPD, Lei nº 13.709/2018).
        </p>
        <p className="mt-3 text-[15px] leading-relaxed text-neutral-700">
          O responsável pelo tratamento dos dados (controlador) é a operação do Escala Log. Para
          qualquer assunto de privacidade, fale conosco pelo canal de contato:{' '}
          <b>{CONTATO_PRIVACIDADE}</b>.
        </p>

        <Section title="1. Quais dados coletamos">
          <p><b>Entregador parceiro</b> (cadastro feito no app):</p>
          <List
            items={[
              'Nome completo, e-mail, telefone, CPF, data de nascimento e endereço (cidade/UF);',
              'Foto de perfil e documentos enviados para aprovação do cadastro (CNH, RG, CRLV, comprovante de residência e selfie, conforme o veículo);',
              'Veículo e placa (moto/carro) e chave Pix para recebimento dos repasses;',
              'Localização em tempo real — somente enquanto você estiver online e tiver dado consentimento explícito no app (detalhes na seção 3);',
              'Histórico de corridas: ofertas recebidas/recusadas, etapas e horários de cada entrega, avaliações recebidas, ocorrências relatadas, carteira de ganhos e solicitações de repasse.',
            ]}
          />
          <p><b>Estabelecimento</b> (cadastro feito no app):</p>
          <List
            items={[
              'Nome do estabelecimento, categoria, CNPJ (opcional), endereço de coleta e suas coordenadas no mapa, telefone;',
              'Nome, e-mail e telefone da pessoa responsável pela conta;',
              'Entregas solicitadas: dados do cliente final informados pela loja (nome, telefone, endereço de entrega e coordenadas, observações, valor do pedido e forma de pagamento), valores cobrados, etapas e horários.',
            ]}
          />
          <p><b>Cliente final</b> (quem recebe a entrega):</p>
          <List
            items={[
              'Nome, telefone e endereço de entrega, informados pelo estabelecimento ao solicitar a entrega — o cliente final não cria conta no Escala Log;',
              'Avaliação do entregador, quando feita pela página pública de rastreamento;',
              'Registros das notificações de acompanhamento enviadas (ex.: WhatsApp com o link de rastreamento).',
            ]}
          />
          <p><b>Equipe administrativa:</b> nome e e-mail dos administradores da plataforma.</p>
          <p><b>Interessados (landing page):</b> nome, telefone, e-mail, cidade e mensagem, quando você preenche o formulário de contato.</p>
          <p><b>Dados do aparelho e da sessão:</b></p>
          <List
            items={[
              'Credenciais de acesso: a senha é guardada apenas de forma criptografada (hash) pelo serviço de autenticação — nunca em texto puro;',
              'Token de notificação push do aparelho, usado para avisar sobre ofertas de corrida e atualizações da entrega (com a sua permissão no sistema do celular);',
              'Dados de sessão guardados localmente no aparelho/navegador para manter você conectado. Não usamos cookies de publicidade nem rastreamento para anúncios.',
            ]}
          />
        </Section>

        <Section title="2. Para que usamos os dados">
          <List
            items={[
              <><b>Operar as entregas:</b> criar conta, analisar e aprovar cadastros, oferecer corridas a entregadores próximos e disponíveis, acompanhar as etapas, calcular preços e repasses e permitir o rastreamento pelo cliente final;</>,
              <><b>Pagamentos:</b> creditar ganhos na carteira do entregador e processar repasses via Pix;</>,
              <><b>Comunicação:</b> enviar notificações sobre a entrega (push e/ou WhatsApp), avisos operacionais e responder contatos de suporte/interessados;</>,
              <><b>Segurança:</b> confirmar a entrega com código de segurança, prevenir fraudes e abusos, registrar ocorrências e manter trilhas de auditoria das operações;</>,
              <><b>Obrigações legais e fiscais:</b> manter registros financeiros e de entregas pelo prazo exigido pela legislação aplicável.</>,
            ]}
          />
          <p>
            As bases legais (LGPD, art. 7º) são, conforme o caso: execução do contrato com você,
            cumprimento de obrigação legal/regulatória, legítimo interesse (segurança e prevenção
            de fraude) e o seu consentimento — em especial para a localização em tempo real e para
            notificações push, que podem ser revogados a qualquer momento.
          </p>
        </Section>

        <Section title="3. Localização do entregador">
          <List
            items={[
              'A localização só é coletada e compartilhada enquanto o entregador estiver online e tiver autorizado o compartilhamento no app (consentimento explícito, com data e hora registradas);',
              'Ao ficar offline ou revogar o consentimento no perfil, o compartilhamento para imediatamente;',
              'Enquanto online, a posição é usada para oferecer corridas próximas e, durante uma entrega, é mostrada ao estabelecimento e ao cliente final (pela página de rastreamento) para acompanhamento;',
              'Guardamos a última posição conhecida e as posições registradas nas etapas das entregas realizadas, como parte do histórico operacional.',
            ]}
          />
        </Section>

        <Section title="4. Com quem compartilhamos">
          <p>Não vendemos dados pessoais e não os usamos para publicidade de terceiros. O compartilhamento é o necessário para a entrega acontecer:</p>
          <List
            items={[
              <><b>Entre os envolvidos na entrega:</b> o estabelecimento e o cliente final veem o primeiro nome, foto, veículo, placa, avaliação média e posição do entregador durante a entrega; o entregador vê nome, endereço e telefone do cliente final e os dados do estabelecimento para coletar e entregar o pedido;</>,
              <><b>Infraestrutura (operadores):</b> o Supabase hospeda nosso banco de dados, autenticação, arquivos (documentos e fotos) e sincronização em tempo real, tratando os dados apenas sob nossas instruções;</>,
              <><b>Mensagens:</b> quando as notificações por WhatsApp estão ativas, o telefone do cliente final e o texto da mensagem (com o link de rastreamento) são enviados à Meta/WhatsApp para entrega da mensagem;</>,
              <><b>Mapas:</b> endereços digitados podem ser enviados a serviços de mapas/geocodificação (OpenStreetMap) para localizar o ponto no mapa e estimar distâncias;</>,
              <><b>Pedido por mensagem:</b> se o estabelecimento usar o recurso de colar o texto de um pedido para preenchimento automático e o provedor de IA estiver ativado, o texto colado (que pode conter nome, telefone e endereço do cliente) é enviado a esse provedor apenas para extrair os campos do pedido;</>,
              <><b>Notificações push:</b> Apple (APNs) e Google (FCM) intermediam o envio das notificações ao aparelho;</>,
              <><b>Autoridades:</b> quando exigido por lei ou ordem judicial.</>,
            ]}
          />
        </Section>

        <Section title="5. Por quanto tempo guardamos">
          <List
            items={[
              'Dados de cadastro, documentos, foto e localização: enquanto a conta existir;',
              'Ao excluir a conta (seção 7), esses dados são apagados. O histórico de entregas concluídas/canceladas e os registros financeiros (valores, datas e repasses) são mantidos de forma anonimizada — sem vínculo com você e sem dados pessoais — pelo prazo necessário às obrigações fiscais/contábeis e à defesa de direitos;',
              'Dados de interessados (formulário de contato): até o contato ser atendido ou você pedir a remoção;',
              'Cópias de segurança da infraestrutura podem reter dados por um período curto adicional até serem sobrescritas.',
            ]}
          />
        </Section>

        <Section title="6. Segurança">
          <p>
            Usamos controles de acesso por perfil (cada usuário só enxerga os próprios dados e os
            das entregas em que está envolvido), documentos em área privada com acesso restrito,
            senhas apenas em formato criptografado (hash), código de segurança para confirmar a
            entrega e conexão criptografada (HTTPS). Nenhum sistema é 100% inviolável, mas
            tratamos incidentes conforme a LGPD, incluindo comunicação à ANPD e aos titulares
            quando exigido.
          </p>
        </Section>

        <Section title="7. Seus direitos e como excluir sua conta">
          <p>Você pode, a qualquer momento (LGPD, art. 18):</p>
          <List
            items={[
              'Confirmar se tratamos dados seus e acessar esses dados;',
              'Corrigir dados incompletos, inexatos ou desatualizados;',
              'Pedir a anonimização, o bloqueio ou a eliminação de dados desnecessários ou tratados em desconformidade com a LGPD;',
              'Pedir a portabilidade dos dados, conforme a regulamentação;',
              'Revogar consentimentos (localização e push) e se opor a tratamentos baseados em legítimo interesse;',
              'Ser informado sobre com quem compartilhamos seus dados.',
            ]}
          />
          <p>
            <b>Excluir a conta dentro do app:</b> entregadores em <b>Perfil → Excluir minha
            conta</b> e estabelecimentos em <b>Relatório → Excluir minha conta</b>. A exclusão
            pede sua senha e a digitação da palavra EXCLUIR, é imediata e irreversível: apaga
            cadastro, documentos, foto e localização, e anonimiza o histórico de entregas e os
            registros financeiros (seção 5). Se houver corrida/entrega em andamento, saldo na
            carteira ou repasse aguardando processamento, o app avisa e a exclusão pode ser feita
            assim que isso se resolver — para você não perder dinheiro nem deixar uma entrega no
            meio do caminho.
          </p>
          <p>
            Para os demais direitos, ou se não conseguir excluir pelo app, escreva para{' '}
            <b>{CONTATO_PRIVACIDADE}</b>. Podemos pedir uma confirmação de identidade antes de
            atender. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).
          </p>
        </Section>

        <Section title="8. Crianças e adolescentes">
          <p>
            O Escala Log é um serviço para maiores de 18 anos: o cadastro de entregador exige
            maioridade e os demais perfis são de uso profissional. Não coletamos intencionalmente
            dados de crianças.
          </p>
        </Section>

        <Section title="9. Alterações desta política">
          <p>
            Podemos atualizar esta política para refletir mudanças no serviço ou na lei. A data no
            topo indica a versão vigente; mudanças relevantes serão avisadas no app ou por e-mail
            antes de entrarem em vigor.
          </p>
        </Section>
      </main>

      <footer className="border-t border-neutral-100 bg-paper">
        <div className="mx-auto flex max-w-3xl flex-col items-center justify-between gap-3 px-5 py-6 text-sm text-neutral-500 md:flex-row">
          <Logo size="sm" />
          <span>Conectando negócios. Movimentando entregas.</span>
          <Link to="/entrar" className="hover:text-ink">Entrar</Link>
        </div>
      </footer>
    </div>
  )
}
