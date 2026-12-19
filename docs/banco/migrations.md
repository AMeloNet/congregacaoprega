# Plano de controle das migrations

Status: Prisma Migrate 7.10.0 configurado. A primeira migration real,
`20260919223000_create_identity_core`, cria contas externas, congregações e
vínculos locais conforme [IDN-001A](../requisitos/IDN-001A.md). A segunda,
`20260920013000_create_access_invitations_and_audit`, acrescenta convites de
acesso e auditoria conforme [IDN-001B](../requisitos/IDN-001B.md). O histórico fictício de
`tests/migration-fixtures/` só pode ser aplicado a bancos descartáveis `_test`.
A política obrigatória está no [AGENTS.md](../../AGENTS.md).

## Incrementos recentes

`20261218000200_dependent_booking` permite que convites, participações e
intervalos de presença identifiquem uma conta ou um dependente sem login.
A chave primária de participação passa a ser reserva e posição, com unicidade
por reserva e participante. Os registros de contas já existentes são preservados.
Aplicar com escritas pausadas e atualizar API e interface antes de reabrir.
A versão anterior pressupõe conta obrigatória. Conferir o [fluxo delegado](../requisitos/PRV-001.md#participação-de-crianças-sem-login)
e a comparação do catálogo com o modelo Prisma.

`20261218000100_simplify_guardians` unifica os menores em `MINOR`. A presença
da conta distingue o perfil com login do dependente sem login. Preserva o
mês e o método antigos, dispensa nova coleta e mantém os vínculos pendentes.
Em `participation_grant`, somente novas autorizações explícitas sem
`reservation_id` valem para todas as reservas. O índice parcial impede
duplicidade vigente por vínculo e acompanhante. Aplicar com escritas pausadas,
atualizar API e interface juntas e conferir o teste de privacidade antes de
reabrir. A API anterior não reconhece as novas autorizações.

`20261217000200_privacy_access` cria `privacy_person`, `guardian_link` e
`participation_grant` com chaves estrangeiras, verificações de faixa e índices
parciais para vínculos e autorizações vigentes. Marca somente contas já existentes
como legadas, permite telefone vazio no cadastro e inicia o compartilhamento
desligado. Aplicar antes da API em horário de baixo uso pelo bloqueio durante a
atualização das contas. Validar o catálogo e o [fluxo PRV-001](../requisitos/PRV-001.md).
Ao classificar adolescente, a API limpa telefone, foto e valores de telefone
do histórico de perfil em todas as congregações e reavalia reservas afetadas.
Após ativar as proteções, uma versão anterior da API ignora as restrições.
Em falha, restringir o acesso e corrigir com nova versão antes de reabrir.

`20261217000100_align_invitation_mail_schema` alinha a fila de convites ao
modelo Prisma. O padrão `CURRENT_TIMESTAMP` de `next_attempt_at` vale para
novas inserções que omitem a coluna. Datas agendadas e valores nulos existentes
são preservados. A troca da restrição de unicidade de `provider_id` pelo índice
único de mesmo nome ocorre na mesma transação, com bloqueio exclusivo da
tabela durante a reconstrução. Aplicar em horário de baixo uso. Em caso de
falha, a transação reverte ambas as mudanças. A API anterior é compatível.
Verificar a atualização com dados e a detecção de alterações no padrão e no
índice em `invitations.integration.spec.ts` e `schema-verification.integration.spec.ts`.

`20261019000100_publisher_profile_face_photo` acrescenta foto de rosto
opcional ao perfil local. A coluna começa vazia, não copia dados pessoais e o
CHECK limita a data URL ao mesmo tamanho da foto de ponto (20 MiB codificados).
O DDL obtém bloqueio breve em `publisher_profile`; aplicar serializado antes do
novo código. O rollback de código preserva as fotos e a coluna, sem remoção de
dados. Critérios e permissões em [UI-004](../requisitos/UI-004.md).

`20261017000800_point_photo_twenty_mb` amplia somente a restrição de tamanho da
foto do ponto para acomodar uma data URL de até 20 MiB de conteúdo (27.962.051
bytes com base64 e prefixo). A API valida o limite binário exato; o CHECK limita
o armazenamento codificado. A migration anterior é preservada. O ALTER troca o
CHECK atomicamente, valida os dados existentes e não reescreve/remove fotos.
Exige bloqueio exclusivo breve em `preaching_point` e verificação das linhas;
aplicar serializado antes de publicar a API com JSON de até 28 MiB. Falha
interrompe a promoção. Rollback de código deve preservar fotos e o CHECK ampliado:
a versão anterior não permite enviar/editar fotos acima de 2 MiB. Não reduzir o
CHECK nem excluir imagens para reverter. Critérios em [UI-004](../requisitos/UI-004.md).

`20261017000700_registration_point_photos` acrescenta cadastro independente de
vínculo (nome, telefone e código único), telefone nos perfis locais, foto opcional
no ponto e evento de aprovação. Tabela nova inicia vazia; colunas existentes
recebem texto vazio, sem copiar dados pessoais. CHECK limita tamanho da foto e
formato do código; código não é credencial. DDL obtém bloqueios breves nas tabelas
de perfis/pontos e no enum de auditoria. Aplicar serializado antes do código novo.
Falha interrompe promoção e requer inspeção de catálogo/histórico, sem reset.
Rollback de código deve preservar tabela, colunas, aprovações e histórico; versão
antiga não oferece cadastro por código nem fotos. Não remover dados para reverter.
Critérios e contratos: [UI-004](../requisitos/UI-004.md).

O incremento de gestão adiciona `20261017000100_reservation_management_history`:
histórico de alterações da reserva e cópia JSON do modelo das séries existentes,
para que ajustar uma ocorrência não modifique as próximas silenciosamente.
O backfill copia os sete campos do modelo da reserva de origem sem gerar reservas.
DDL e backfill obtêm bloqueio em `reservation_series`; volume é o número de séries.
Aplicar pelo job serializado, após teste em PostgreSQL descartável; falha interrompe
promoção e exige inspeção do histórico e catálogo. Rollback preserva dados, mas
código antigo volta a ler o modelo da reserva mutável e não é seguro após ajustes
na origem. Sem reset, exclusão ou edição de migrations incorporadas.

`20261017000200_reservation_invitations_notices` cria convites de designação e
avisos/caixa de saída, sem backfill. Índices parciais garantem uma posição e um
destinatário por convite pendente na reserva; o serviço serializa também com
participações confirmadas. Expiração é validada nas consultas e operações,
independentemente do processamento periódico. Índices de caixa de entrada e
retentativas não incluem conteúdo das mensagens. DDL se limita às novas tabelas,
índices e referências das FKs. Aplicar somente por migration serializada; falha
exige diagnóstico, sem reset nem marcação manual. Código anterior não considera
convites como ocupação: rollback após criar convites exige suspender alterações
de reservas até restaurar a validação, preservando tabelas, avisos e histórico.

`20261017000300_reservation_exits_attendance` cria períodos efetivos de participação,
comandos idempotentes, seleção de destinatários administrativos e verificações de
mínimo no início. O backfill copia responsável e participantes existentes, limitando
o intervalo ao cancelamento já persistido, sem criar ou cancelar designações.
Volume linear no total de reservas/participações; FKs e leitura do backfill podem
aguardar gravações concorrentes. Aplicar serializado antes do código novo; falha
interrompe promoção e requer diagnóstico, sem reset nem conciliação automática.
Código anterior ignora períodos encerrados e não é seguro após desistências ou
cancelamento parcial: suspender gravações antes de eventual rollback e preservar
as novas tabelas. A comparação de schema e os testes usam bancos descartáveis.

`20261017000400_reservation_creator_publisher_names` preserva o criador atual das
reservas existentes e muda a chave de idempotência para usar esse criador, que não
muda na troca de responsável. Backfill linear no total de reservas; ALTER TABLE,
FK e recriação do índice exigem bloqueios e aplicação serializada antes do código.
O novo cadastro de nomes é local por vínculo, inicialmente vazio, com histórico
JSON e FK composta que impede nome sem associação à congregação. Não gerar nomes
por e-mail nem copiar dados pessoais para fixtures. Falha interrompe promoção e
requer diagnóstico; código anterior não preserva idempotência após troca, portanto
rollback exige suspender gravações e preservar colunas/tabelas e dados.

## Antes da primeira migration

`20261017000600_schedule_email_delivery` acrescenta transporte, envelope privado
e primeiro instante de tentativa à fila, permite suspender reenvios com próxima
tentativa nula, torna único o ID do provedor e registra eventos mínimos de entrega.
Tentativas anteriores são identificadas como captura; não migrar para envio real.
DDL requer breve bloqueio da fila e criação de índice; aplicar serializado antes
do código. A tabela de eventos começa vazia. Retentativas e revisão de rollback
estão em [avisos Resend](../operacao/avisos-resend.md). Não remover a fila ou seus
eventos para recuperar uma tentativa incerta.

`20261017000500_monthly_report_versions` cria snapshots imutáveis de emissão,
com índices únicos por mês/versão e autor/chave, e FK composta ao estado mensal.
Tabela começa vazia; meses já finalizados não recebem versões silenciosamente.
Snapshot contém nomes e os dados mínimos de impressão, sem e-mails. DDL se limita
à nova tabela, índices e referências. Aplicar serializado antes do código; falha
interrompe promoção e requer diagnóstico sem reset. Rollback preserva versões,
mas código anterior não as emite nem oferece reimpressão; não usar impressão
demonstrativa como substituta de snapshot persistido.

1. Aprovar por ADR a ferramenta que será a autoridade do histórico, sua versão
   e a versão principal do PostgreSQL.
2. Definir diretório, formato, identificadores únicos e nomes em inglês.
3. Documentar os comandos reais de geração local, revisão, aplicação e consulta
   do histórico, além da verificação de divergência entre schema e modelo.
4. Preparar bancos descartáveis e dados fictícios para criação e atualização.
5. Demonstrar que a validação detecta falhas e interrompe a promoção.

Comandos executáveis estão em [CONTRIBUTING.md](../../CONTRIBUTING.md). Prisma
Migrate 7.10.0 é a autoridade do histórico, com SQL em
`packages/database/prisma/migrations/<timestamp>_<name>/migration.sql`.
O histórico real começa com IDN-001A. Não há dados reais a transformar na
versão anterior, que possuía apenas um schema vazio.

Na versão 7, a geração local usa o fluxo `migrate dev`, que requer
banco sombra descartável; aplicação em ambiente persistente usa `migrate deploy`.
Os scripts `db:migrate:*` do pacote de banco expõem essas operações.
O cliente deve ser gerado explicitamente; não depender da geração automática
de versões anteriores. [Referência da versão 7](https://www.prisma.io/docs/cli/v7/migrate/dev).

`migrate diff` não deve ser usado como prova isolada quando a migration tiver
índices parciais ou restrições SQL sem representação no Prisma. Os testes de
integração comparam o catálogo completo dos objetos usados nesta etapa com
outro banco descartável criado pelo histórico real. Uma segunda referência,
criada pelo SQL de `migrate diff --from-empty --to-schema`, compara os objetos
representados no modelo Prisma; apenas CHECKs e índices parciais são excluídos
dessa segunda comparação. Eles continuam obrigatórios na comparação com o SQL.
Mutações controladas devem comprovar a detecção de divergências de colunas,
defaults, enums, CHECKs, índices parciais e views. `migrate status` verifica o
histórico de aplicação, não substitui a comparação de schema.
[Limitação documentada](https://www.prisma.io/docs/cli/v7/migrate/diff).
Contrato, limites e resultados: [revisão do PR #7](../testes/idn-001-revisao-pr7.md).

O índice de congregação/destinatário em `AccessInvitation` usa `map` explícito
para o nome físico truncado pelo PostgreSQL ao aplicar a segunda migration.
Esse mapeamento reconcilia o modelo com o banco existente; não renomeia nem
recria o índice, e o histórico SQL permanece intacto.

## Entrega de cada alteração

A migration deve acompanhar o modelo e o requisito que a motivou, incluindo
restrições, índices, permissões ou transformação de dados obrigatória. O PR
explica finalidade, SQL efetivo, compatibilidade, volume estimado, bloqueios,
transações e recuperação de falhas parciais.

Migrations incorporadas à `main`, publicadas ou aplicadas em ambientes
persistentes não podem ser editadas, excluídas ou reordenadas. Correções são
novas migrations. Dados fictícios de demonstração ficam separados.

## Matriz de validação antes da promoção

| ID | Validação | Evidência esperada |
| --- | --- | --- |
| T-MIG-01 | Aplicar todo o histórico em banco vazio | Schema final criado e testes de integração aprovados |
| T-MIG-02 | Atualizar a versão anterior suportada com dados fictícios representativos | Dados preservados ou transformados conforme requisito; relações e constraints corretas |
| T-MIG-03 | Executar novamente o aplicador | Nenhuma migration concluída reaplicada |
| T-MIG-04 | Verificar divergências entre banco, modelo e histórico | Divergência intencional em banco descartável detectada; estado esperado sem divergência |
| T-MIG-05 | Executar testes de integridade, isolamento e concorrência no banco atualizado | Nenhum acesso entre congregações ou violação das capacidades |
| T-MIG-06 | Exercitar o procedimento de recuperação aplicável | Restauração ou correção validada, com limites e possíveis perdas documentados |

As fixtures demonstram somente o aplicador; o histórico real exige essas provas
na respectiva entrega. Resultados desta etapa estão no
[registro TEC-001](../testes/tec-001-evidencias.md).

## Aplicação e recuperação

Homologação e produção recebem os mesmos artefatos revisados e testados, por
um job exclusivo e serializado por ambiente, com credenciais próprias.
A aplicação usa conta de privilégio mínimo. Nunca registrar segredos em logs.

Não sincronizar schema diretamente nem gerar migrations ou resetar bancos em
ambientes persistentes. Falha interrompe a promoção e exige diagnóstico antes
de qualquer conciliação manual do histórico.

Preferir adicionar estruturas, migrar dados e remover estruturas antigas em
etapas compatíveis. Reverter o código não reverte o banco. Mudanças destrutivas
exigem autorização para o ambiente afetado, cópia recuperável e procedimento
de recuperação testado. Testar restauração periodicamente; apenas ter um
arquivo de backup não comprova recuperação.

## Organização mensal PRG-001

`20261016000600_create_reservation_participation` cria participações adicionais,
com FKs para reserva/conta, posição restrita a 2 ou 3, chave primária reserva/conta,
índice único reserva/posição e índice de agenda por conta/início. CHECK exige que
início efetivo não anteceda ingresso. É aditiva, sem backfill: responsável continua
na posição 1 do registro existente. Bloqueios de DDL limitados à estrutura nova e
referências das FKs. Aplicar por `migrate deploy` no fluxo serializado; falha exige
diagnóstico de catálogo/histórico antes de conciliação. Reverter código preserva
participações; não apagar dados para reverter. Teste HTTP/PostgreSQL:
`open-positions.integration.spec.ts`. Não aplicada em staging neste incremento.
Após haver ingressos, reverter somente o código para uma versão anterior exige
interromper alterações de reservas até restabelecer a validação de participações:
a versão antiga não considera essas pessoas na agenda. Preservar as tabelas
não torna esse rollback funcionalmente seguro por si só.

`20261016000500_create_weekly_recurrence` acrescenta séries e ocorrências por data,
autores de ativação/encerramento e tentativas de geração. Índices únicos por origem,
série/data e reserva impedem duplicação; CHECKs exigem resultado coerente (reserva
ou motivo de indisponibilidade) e encerramento com autor. Não transforma nem apaga
reservas. DDL aditivo, restrito a estruturas novas e referências de FKs. Falha
interrompe promoção e exige diagnóstico do catálogo/histórico antes de conciliação;
reverter código preserva séries, reservas e tentativas. Teste representativo com
PostgreSQL descartável: `recurrence.integration.spec.ts`. Não aplicar em staging.

`20261016000400_create_reservation_core` acrescenta somente a tabela de reservas
e índices, com CHECKs de duração/hora/intervalo, FKs e chave única de requisição.
Sem transformação de dados. Aplicar apenas em banco descartável nesta entrega;
falha interrompe promoção e exige diagnóstico antes de conciliação. Reverter
código preserva registros. Ver [ADR-0003](../decisoes/0003-reserva-minima.md).

`20261016000300_create_schedule_month` cria estado mensal por congregação e seu
histórico de transições com ator e instante. É aditiva, sem conversão de dados.
Ausência de registro equivale a mês aberto. CHECKs restringem mês e estados;
FKs preservam congregação, autor e referência mensal. Requer `migrate deploy`;
não aplicar em staging nesta entrega. Bloqueios de DDL limitam-se às estruturas
novas e referências; falhas interrompem promoção, exigindo inspeção do catálogo e
do histórico Prisma antes de conciliar. Reverter código preserva tabelas e histórico.
Teste HTTP com PostgreSQL: `monthly-schedule.integration.spec.ts`.

## Inventário EQP-001

`20261015000100_create_equipment` cria `equipment`, `equipment_state_history` e `equipment_type`. É aditiva, sem transformação de dados anteriores; volume inicial zero. Cria CHECKs de comprimento e índice único de expressão `(congregation_id, lower(name))`, não representado pelo Prisma; revisar pelo SQL. Os bloqueios limitam-se às novas estruturas e às referências das FKs. Aplicar por `migrate deploy` no job serializado; falha parcial interrompe promoção e exige diagnóstico antes de conciliar histórico. Reverter código preserva as tabelas e o histórico, sem exclusão automática.

## Horários semanais PRG-001

O modelo por ponto abaixo substitui o uso das restrições globais descritas
nesta seção; o histórico antigo é preservado.

`20261016000100_create_weekly_hours` acrescenta `congregation.weekly_hours_version`
(padrão zero), `weekly_hours_day` e `weekly_hours_history`. Preserva o fuso já
existente e os demais cadastros; ausência de linhas significa 24 horas disponíveis
em cada dia. As tabelas novas começam vazias. CHECKs SQL restringem dia, modo e
formato geral dos intervalos JSON; a API valida cada intervalo e sobreposição.
O modelo Prisma acompanha tabelas, coluna, chaves e índice do histórico.

A coluna com default constante requer breve bloqueio DDL de `congregation`;
as FKs também referenciam contas existentes. O salvamento da semana serializa
pela linha da congregação e grava histórico na mesma transação. Aplicar somente
por `migrate deploy` no job serializado autorizado; esta entrega aplica apenas
em banco descartável, sem staging. Em falha, interromper promoção e diagnosticar
o histórico antes de conciliar. Reverter o código preserva configuração e
histórico; não remover tabelas ou coluna automaticamente.

## Horários semanais por ponto

`20261016000200_create_point_weekly_hours` adiciona versão de edição em
`preaching_point` e cria `point_weekly_hours_day` e
`point_weekly_hours_history`, com FKs para ponto e autor, CHECKs de dia/modo/array
e índice do histórico por ponto/data. O modelo Prisma acompanha a migration.
A congregação do ponto é validada no servidor antes de qualquer leitura ou
escrita. O fuso permanece em `congregation` e sua versão compartilhada protege
alterações concorrentes, inclusive entre pontos diferentes.

Conforme decisão explícita do mantenedor, não há cópia dos horários globais.
As tabelas novas começam vazias, e pontos existentes e novos oferecem 24 horas
em cada dia até receberem configuração própria. Os registros e histórico globais
são preservados, porém deixam de ser usados pela API e interface atuais.

Migration aditiva, sem transformação ou remoção de dados. A coluna com default
constante requer breve bloqueio DDL em `preaching_point`; FKs também referenciam
contas. Aplicar por `migrate deploy` serializado, após validação em PostgreSQL
descartável. Falha interrompe promoção e exige diagnóstico antes de conciliar
histórico. Não editar migrations anteriores. Reverter código não remove novas
estruturas; voltar à versão global reexibiria horários históricos e exige revisão
operacional antes de eventual rollback. Esta entrega não aplica a migration em
staging automaticamente.
