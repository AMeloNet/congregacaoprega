# congregacaoprega

Sistema web responsivo para organizar equipamentos, pontos, horários, participantes
e designações de pregação em múltiplas congregações, com isolamento dos dados
de cada congregação.

## Estado do projeto

A [especificação da versão 1.0 e as pendências por prioridade](docs/requisitos/V1-000.md)
orientam o piloto de 5 a 10 usuários em uma congregação, com serviços gratuitos.

A aplicação integra Auth0, API e PostgreSQL. Equipamentos, pontos, horários,
reservas, convites e versões do relatório mensal já têm persistência.
Há [evidências de homologação de reservas e programação](docs/testes/res-001-programacao-staging.md).
A [prévia estática](https://congregacaoprega-preview.onrender.com/) usa dados
fictícios. A validação para uso real segue os critérios da versão 1.0.

## Documentação

- [Privacidade, proteção de menores e permissões da versão 1.0](docs/requisitos/PRV-001.md).

- [Melhorias das telas, aprovação por código e fotos dos pontos](docs/requisitos/UI-004.md).

- [Regras de colaboração e desenvolvimento](AGENTS.md).
- [Escopo do MVP e próximos passos](docs/requisitos/MVP-001.md).
- [Protótipo navegável UI-001](docs/requisitos/UI-001.md), [temas e cores pessoais UI-002](docs/requisitos/UI-002.md) e seus [cenários de teste](docs/testes/cenarios-ui-002.md).
- [Regras e critérios de aceitação das reservas](docs/requisitos/RES-001.md).
- [Tipos de equipamento e capacidade dos locais](docs/requisitos/EQP-001.md).
- [Programação mensal e relatório Testemunho Público](docs/requisitos/PRG-001.md).
- [Proposta de arquitetura](docs/decisoes/0001-arquitetura-inicial.md).
- [Versões propostas](docs/arquitetura/versoes-propostas.md).
- [Escopo da primeira etapa técnica](docs/requisitos/TEC-001.md).
- [Proposta de identidade e associação à congregação](docs/requisitos/IDN-001.md).
- [Fluxos funcionais de identidade e acesso](docs/requisitos/IDN-001C.md).
- [Decisão de identidade gerenciada para o piloto](docs/decisoes/0002-identidade-gerenciada.md).
- [Operação da identidade com Auth0](docs/operacao/identidade-auth0.md).
- [Cenários de testes de identidade](docs/testes/cenarios-identidade.md).
- [Hospedagem gerenciada e estimativa de custos](docs/operacao/hospedagem-proposta.md).
- [Publicação da prévia visual UI-001](docs/requisitos/PBL-001.md).
- [Evidências da publicação PBL-001](docs/testes/pbl-001-evidencias.md).
- [Publicação funcional controlada PBL-002](docs/requisitos/PBL-002.md) e seus [cenários de validação](docs/testes/cenarios-pbl-002.md).
- [Estratégia e cenários de testes](docs/testes/estrategia.md).
- [Cenários de horários, equipamentos e programação mensal](docs/testes/cenarios-programacao.md).
- [Plano de controle das migrations](docs/banco/migrations.md).
- [Guia de instalação e testes](CONTRIBUTING.md).
- [Evidências da base técnica](docs/testes/tec-001-evidencias.md).
- [Revisão e evidências de IDN-001A/B no PR #7](docs/testes/idn-001-revisao-pr7.md).
- [Evidências locais da IDN-001C](docs/testes/idn-001c-evidencias.md).

## Como o desenvolvimento será feito

A primeira versão exige conexão e usa Auth0 para autenticação. A ampliação
para até 100 publicadores depende dos resultados do piloto e da validação
das cotas de hospedagem, armazenamento e e-mail.

1. Definimos o escopo e os critérios de aceitação de cada etapa.
2. Documentamos o comportamento e criamos ou ajustamos um teste representativo,
   quando aplicável.
3. Implementamos e executamos esse teste; testes já aprovados não precisam ser
   repetidos, salvo se forem diretamente afetados ou houver indício de regressão.
4. Enviamos documentação, código, migrations e evidências ao Git remoto, abrimos
   um Pull Request e fazemos o merge na `main` sem autorização adicional.
   Merge por squash também é permitido sem autorização adicional.
   Os quatro checks de CI do PR não são pré-requisito; basta o teste
   representativo local passar.
5. A liberação para produção continua exigindo decisão específica.

Os comandos de instalação, execução e atualização da base inicial estão em
[CONTRIBUTING.md](CONTRIBUTING.md). As verificações que dependem de PostgreSQL
real ou contêiner serão comprovadas pela CI antes da incorporação.

## Licença

Licenciado sob a [GNU AGPL versão 3](LICENSE), identificador
`AGPL-3.0-only`. Versões modificadas oferecidas pela rede devem disponibilizar
o código-fonte correspondente aos usuários, conforme os termos da licença.
O uso comercial é permitido. A licença do código não autoriza divulgar dados
pessoais dos usuários.
