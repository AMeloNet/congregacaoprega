# Preparação de produção no Render

Estado: **planejamento; produção ainda não criada nem validada**. Este documento
não cria serviços, banco, credenciais ou integração de e-mail e não autoriza
tratar homologação ou a prévia estática como produção.

## Inventário verificado

Em 24/12/2026, a consulta ao workspace Render `congregacaoprega` retornou o
Web Service `congregacaoprega-staging` e o Static Site
`congregacaoprega-preview`. Não retornou projetos nem bancos PostgreSQL
gerenciados pelo Render. Essa consulta não determina a existência de bancos
externos ao Render. A homologação usa banco externo e deve permanecer isolada.

O Web Service funcional de homologação estava `live` no commit
`5789c83ccba7f049c374eff1839e4f3722f5077d`. A verificação de CI desse commit
foi aprovada. Registrar e verificar novamente o SHA e seus checks antes de
qualquer publicação futura, pois a `main` pode mudar.

## Escolhas confirmadas e recursos pendentes

- Objetivo inicial confirmado: operação real para uma congregação. Definir a
  URL canônica e o plano de serviço compatível com a disponibilidade desejada.
  Confirmar preço e eventuais limites no Render antes da contratação.
- Provedor de banco confirmado: novo PostgreSQL Neon separado de homologação.
  Preparar o provisionamento do banco de produção;
  confirmar versão, recuperação, backup, restauração e credenciais distintas
  para aplicação e migrations. Nunca copiar dados ou credenciais da homologação.
- Definir tenant e cliente Auth0 de produção, URLs de callback/logout, domínio e
  o método de entrega de e-mail de verificação e recuperação.
- Definir e validar o transporte de convites e avisos. Captura não entrega
  mensagens; sessões ficam em memória e o processamento depende do serviço ativo,
  com limitações em reinícios, suspensão e múltiplas réplicas. Não declarar entrega ou disponibilidade sem
  verificar a configuração e os fluxos efetivos.
- Definir responsáveis, retenção, resposta a incidentes e metas de recuperação.
  Ensaiar backup e restauração em ambiente descartável antes de dados reais.

## Procedimento proposto para uma publicação

1. Identificar explicitamente workspace, serviço e banco de produção; verificar
   a versão atualmente ativa e mudanças em relação ao SHA a publicar. Usar um
   Web Service com o `Dockerfile` do repositório, que serve frontend e API na
   mesma origem. A prévia estática não substitui esse serviço.
2. Configurar segredos somente no cofre do provedor, sem copiá-los para Git,
   logs ou documentação. Usar valores exclusivos de produção e conferir
   presença, permissões e URLs conforme o contrato da aplicação.
3. Revisar o histórico de migrations e o plano de recuperação para o banco
   identificado. Aplicar migrations versionadas por um job serializado usando
   a credencial de migration, antes de promover o mesmo SHA da aplicação.
   Interromper a publicação em caso de falha ou divergência; não usar reset,
   `db push` ou edição de migration já aplicada.
4. Acompanhar o deploy até o Render indicar `live`; um acionamento aceito não
   comprova que o serviço entrou em operação. Conferir saúde viva e prontidão,
   arquivos servidos, sessão, login/logout e isolamento de permissões com contas
   de teste. Validar o envio de e-mail somente pelo canal autorizado.
5. Registrar evidências sem informações pessoais ou segredos. A reversão da
   aplicação não desfaz migrations ou mensagens; verificar compatibilidade e
   recuperação antes de qualquer rollback.

Os requisitos funcionais e de implantação atuais estão em
[PBL-002](../requisitos/PBL-002.md),
[migrations](../banco/migrations.md) e
[hospedagem proposta](hospedagem-proposta.md). PBL-002 descreve homologação e
não deve ser interpretada como comprovação de prontidão para dados reais.
