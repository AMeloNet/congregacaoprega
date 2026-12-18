import { useEffect, useState, type FormEvent } from 'react';
import './privacy.css';

const bands = {
  UNDER_12: 'Até 11 anos',
  '12_15': '12 a 15 anos',
  '16_17': '16 a 17 anos',
  ADULT: '18 anos ou mais',
};
type Person = {
  accountId: string | null;
  personId: string | null;
  name: string;
  age_band: keyof typeof bands | null;
};
type Slot = { date: string; hour: number; point: string };
type Choice = Slot & {
  id: string;
  name: string | null;
  position: number;
  duration: number;
};
type Link = {
  id: string;
  name: string | null;
  age_band: keyof typeof bands | null;
  confirmed_at: string | null;
  verified_at: string | null;
  guardian_id?: string;
  person_id?: string;
  groupId: string;
  groupName: string;
  schedule: (Slot & { id: string; confirmed: boolean })[];
  grants: (Slot & {
    grantId: string;
    companion: string | null;
    ended: boolean;
    withdrawn: boolean;
  })[];
};
type Dashboard = { accountId: string; people?: Person[]; links: Link[] };
type Save = (
  action: string,
  data: Record<string, string>,
  groupId?: string,
) => void;
const base = (group: string) =>
  '/api/congregations/' + encodeURIComponent(group) + '/privacy/';
function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<
    string,
    string
  >;
}
function slot(s: Slot) {
  return (
    s.date.split('-').reverse().join('/') + ' · ' + s.hour + 'h · ' + s.point
  );
}
async function request(
  path: string,
  csrf?: string,
  data?: Record<string, string>,
) {
  const response = await fetch(
    path,
    data
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrf ?? '',
          },
          body: JSON.stringify(data),
        }
      : {},
  );
  if (!response.ok)
    throw new Error(
      response.status === 409
        ? 'Registro já existente. Atualize a lista.'
        : response.status === 400
          ? 'Confira os códigos e a compatibilidade entre a faixa e o mês informado.'
          : response.status === 403
            ? 'Ação não permitida. Verifique o acesso e a situação do vínculo.'
            : response.status === 404
              ? 'Código indisponível ou sem opções elegíveis.'
              : 'Não foi possível concluir. Atualize e tente novamente.',
    );
  return response.json();
}
function Method() {
  return (
    <label>
      Método de conferência
      <select required name="method" defaultValue="">
        <option value="">Selecione</option>
        <option value="IN_PERSON">Presencial</option>
        <option value="VERIFIED_RECORD">Conferência de registro</option>
      </select>
    </label>
  );
}
function Administration({
  people,
  accountId,
  save,
}: {
  people: Person[];
  accountId: string;
  save: Save;
}) {
  const [band, setBand] = useState('');
  const [external, setExternal] = useState(false);
  const minors = people.filter((p) => p.age_band && p.age_band !== 'ADULT');
  const pending = people.filter(
    (p) => p.accountId !== accountId && !p.age_band,
  );
  const child = band === 'UNDER_12';
  return (
    <>
      <form
        onSubmit={(e) => {
          const data = values(e);
          const person = child
            ? data.name
            : pending.find((p) => p.accountId === data.accountId)?.name;
          if (
            window.confirm(
              'Registrar ' +
                bands[band as keyof typeof bands] +
                ' para ' +
                person +
                '? A classificação não pode ser alterada nesta tela.' +
                (child || band === 'ADULT'
                  ? ''
                  : ' Isso remove telefone e foto em todas as congregações e pode suspender participações.'),
            )
          )
            save(child ? 'dependent' : 'age', data);
        }}
      >
        <h3>Verificar idade</h3>
        <p>
          Confira pessoalmente ou consulte um registro. Não anexe nem transcreva
          documentos. A faixa da conta vale em todas as congregações.
        </p>
        <label>
          Faixa etária
          <select
            required
            name="ageBand"
            value={band}
            onChange={(e) => setBand(e.target.value)}
          >
            <option value="">Selecione</option>
            {Object.entries(bands).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
                {key === 'UNDER_12' ? ' · novo perfil sem login' : ''}
              </option>
            ))}
          </select>
        </label>
        {band && (
          <>
            {child ? (
              <label>
                Nome do dependente
                <input required name="name" maxLength={120} />
              </label>
            ) : (
              <label>
                Conta sem classificação
                <select name="accountId" required defaultValue="">
                  <option value="">
                    {pending.length ? 'Selecione' : 'Nenhuma conta pendente'}
                  </option>
                  {pending.map((p) => (
                    <option key={p.accountId} value={p.accountId!}>
                      {p.name} · {p.accountId!.slice(-8)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {band !== 'ADULT' && (
              <label>
                Mês em que completa 18 anos
                <input
                  required
                  type="month"
                  name="majorityMonth"
                  placeholder="AAAA-MM"
                />
              </label>
            )}
            <Method />
            <button className="button" disabled={!child && !pending.length}>
              {child ? 'Cadastrar dependente' : 'Registrar faixa etária'}
            </button>
          </>
        )}
      </form>
      <form
        onSubmit={(e) => {
          const data = values(e);
          save('link', { ...data, guardianId: data.guardianId!.trim() });
        }}
      >
        <h3>Vincular responsável legal</h3>
        {minors.length ? (
          <>
            <label>
              Dependente
              <select required defaultValue="" name="personId">
                <option value="">Selecione</option>
                {minors.map((p) => (
                  <option key={p.personId} value={p.personId!}>
                    {p.name} · {bands[p.age_band!]} · {p.personId!.slice(-8)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={external}
                onChange={(e) => setExternal(e.target.checked)}
              />{' '}
              Usar código de conta, inclusive de outra congregação
            </label>
            {external ? (
              <label>
                Código fornecido pelo responsável em Dependentes
                <input name="guardianId" required autoComplete="off" />
              </label>
            ) : (
              <label>
                Responsável legal
                <select name="guardianId" defaultValue="" required>
                  <option value="">Selecione</option>
                  {people
                    .filter(
                      (p) =>
                        p.accountId && (!p.age_band || p.age_band === 'ADULT'),
                    )
                    .map((p) => (
                      <option value={p.accountId!} key={p.accountId}>
                        {p.name} · {p.accountId!.slice(-8)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <button className="button">Solicitar confirmação</button>
          </>
        ) : (
          <p>Cadastre ou classifique um menor para iniciar o vínculo.</p>
        )}
      </form>
    </>
  );
}
function Authorizations({
  link,
  csrf,
  save,
}: {
  link: Link;
  csrf: string;
  save: Save;
}) {
  const [code, setCode] = useState('');
  const [options, setOptions] = useState<Choice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function lookup(reservationId: string) {
    setLoading(true);
    setError('');
    setCode(reservationId);
    setOptions([]);
    try {
      setOptions(
        await request(base(link.groupId) + 'options', csrf, {
          reservationId,
          linkId: link.id,
        }),
      );
    } catch {
      setError(
        'Reserva indisponível ou sem adulto confirmado e verificado. Confira o código.',
      );
    } finally {
      setLoading(false);
    }
  }
  const first = options[0];
  return (
    <>
      {link.schedule.map((s) => (
        <p key={s.id}>
          {s.confirmed ? 'Participação confirmada' : 'Convite pendente'} ·{' '}
          {slot(s)}{' '}
          <button
            className="button outline"
            disabled={loading}
            onClick={() => lookup(s.id)}
          >
            Ver acompanhantes
          </button>
        </p>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void lookup(code.trim());
        }}
      >
        <label>
          Código da reserva
          <input
            required
            disabled={loading}
            value={code}
            autoComplete="off"
            onChange={(e) => {
              setOptions([]);
              setCode(e.target.value);
            }}
          />
        </label>
        <small>
          Para uma vaga aberta, peça o código disponível nos detalhes da
          reserva.
        </small>
        <button className="button outline" disabled={loading}>
          {loading ? 'Consultando…' : 'Consultar reserva'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {first && (
        <form
          onSubmit={(e) => {
            const data = values(e);
            if (
              window.confirm(
                'Autorizar a participação de ' +
                  link.name +
                  ' com o adulto escolhido somente nesta reserva?',
              )
            )
              save(
                'grant',
                { linkId: link.id, reservationId: code, ...data },
                link.groupId,
              );
          }}
        >
          <strong>
            {slot(first)} · {first.duration}h de duração
          </strong>
          <label>
            Adulto confirmado
            <select name="companionId" defaultValue="" required>
              <option value="">Selecione</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name || 'Nome indisponível'} · posição {o.position}
                </option>
              ))}
            </select>
          </label>
          <p>
            Confirme a identidade do adulto antes de autorizar. A autorização
            não ocupa a vaga.
          </p>
          <button className="button">
            Autorizar participação e acompanhante
          </button>
        </form>
      )}
      <h4>Histórico de autorizações</h4>
      {!link.grants.length && <p>Nenhuma autorização registrada.</p>}
      {link.grants.map((g) => (
        <p key={g.grantId}>
          {slot(g)} · {g.companion || 'Nome indisponível'} ·{' '}
          {g.withdrawn ? (
            'Retirada'
          ) : g.ended ? (
            'Encerrada'
          ) : (
            <button
              className="button outline"
              onClick={() => {
                if (
                  window.confirm(
                    'Retirar autorização? Sem outro acompanhante autorizado, a participação será suspensa.',
                  )
                )
                  save(
                    'withdraw',
                    { linkId: link.id, grantId: g.grantId },
                    link.groupId,
                  );
              }}
            >
              Retirar autorização
            </button>
          )}
        </p>
      ))}
    </>
  );
}
export function PrivacyPanel({
  csrfToken,
  group,
}: {
  csrfToken: string;
  group?: string | undefined;
}) {
  const [data, setData] = useState<Dashboard>();
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  function reload() {
    setError('');
    setData(undefined);
    setRevision((v) => v + 1);
  }
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = group
          ? await Promise.all([
              request(base(group) + 'people'),
              request(base(group) + 'links'),
            ]).then(([directory, links]) => ({ ...directory, links }))
          : await request('/api/privacy/dependents');
        if (active) setData(result);
      } catch {
        if (active)
          setError(
            'Não foi possível carregar os vínculos. Confira seu acesso e tente novamente.',
          );
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [group, revision]);
  const save: Save = async (action, body, groupId = group) => {
    if (busy || !groupId) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await request(base(groupId) + action, csrfToken, body);
      setMessage(
        action === 'link'
          ? 'Vínculo solicitado. Confira a referência com o responsável em particular.'
          : 'Alteração registrada.',
      );
      reload();
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : 'Falha na comunicação. Atualize a lista antes de repetir a operação.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel privacy-panel">
      <h2>{group ? 'Proteção de menores' : 'Dependentes'}</h2>
      <button
        className="button outline"
        disabled={busy}
        onClick={() => {
          setMessage('');
          reload();
        }}
      >
        Atualizar lista
      </button>
      {message && (
        <p role="status" className="feedback success">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="feedback error">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Carregando vínculos…</p>}
      {data && (
        <fieldset disabled={busy}>
          {data.people ? (
            <Administration
              people={data.people}
              accountId={data.accountId}
              save={save}
            />
          ) : (
            <>
              <label>
                Meu código de conta
                <input
                  readOnly
                  value={data.accountId}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
              <p>
                Envie o código somente ao administrador local. Confira com ele a
                referência do vínculo antes de confirmar.
              </p>
            </>
          )}
          <h3>Vínculos</h3>
          {!data.links.length && <p>Nenhum vínculo disponível.</p>}
          {data.links.map((l) => {
            const guardian = data.people?.find(
              (p) => p.accountId === l.guardian_id,
            );
            return (
              <article key={l.id}>
                <h4>
                  {l.name || l.groupName || 'Nome indisponível'}{' '}
                  {l.age_band && '· ' + bands[l.age_band]}
                </h4>
                <p>
                  {group
                    ? 'Responsável legal: ' +
                      (guardian?.name ?? 'Conta externa') +
                      ' · ' +
                      l.guardian_id?.slice(-8)
                    : l.name && l.groupName}{' '}
                  · Referência {l.id.slice(-8)}
                </p>
                <p>
                  {l.verified_at
                    ? 'Vínculo validado'
                    : l.confirmed_at
                      ? 'Aguardando conferência administrativa'
                      : 'Aguardando confirmação do responsável'}
                </p>
                {!group && !l.confirmed_at && (
                  <button
                    className="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          'Confirma que é responsável legal pelo menor da referência ' +
                            l.id.slice(-8) +
                            '?',
                        )
                      )
                        save('confirm', { linkId: l.id }, l.groupId);
                    }}
                  >
                    Confirmar responsabilidade legal
                  </button>
                )}
                {group &&
                  l.confirmed_at &&
                  !l.verified_at &&
                  (l.guardian_id === data.accountId ? (
                    <p>Outro administrador deve validar seu vínculo.</p>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        const body = values(e);
                        if (
                          window.confirm(
                            'Confirma a maioridade e a representação legal desta pessoa?',
                          )
                        )
                          save('verify', {
                            linkId: l.id,
                            guardianAgeBand: 'ADULT',
                            ...body,
                          });
                      }}
                    >
                      <Method />
                      <button className="button">
                        Validar maioridade e representação
                      </button>
                    </form>
                  ))}
                {!group && l.verified_at && (
                  <Authorizations link={l} csrf={csrfToken} save={save} />
                )}
                <button
                  className="button outline"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Revogar o vínculo e todas as suas autorizações? Participações sem cobertura serão suspensas.',
                      )
                    )
                      save('revoke', { linkId: l.id }, l.groupId);
                  }}
                >
                  Revogar vínculo
                </button>
              </article>
            );
          })}
        </fieldset>
      )}
    </section>
  );
}
