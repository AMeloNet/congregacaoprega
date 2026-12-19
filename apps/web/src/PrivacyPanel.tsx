import { useEffect, useState, type FormEvent } from 'react';
import './privacy.css';

const bands = {
  MINOR: 'Menor de 18 anos',
  ADULT: '18 anos ou mais',
};
type Person = {
  accountId: string | null;
  personId: string | null;
  name: string;
  age_band: keyof typeof bands | null;
};
type Slot = { date: string; hour: number; point: string };
type Link = {
  id: string;
  name: string | null;
  age_band: keyof typeof bands | null;
  verified_at: string | null;
  guardian_id?: string;
  person_id?: string;
  groupId: string;
  dependentId?: string | null;
  groupName: string;
  schedule: (Slot & {
    id: string;
    confirmed: boolean;
    invitationId?: string;
    duration: number;
  })[];
  grants: (Slot & {
    grantId: string;
    standing: boolean;
    reference: string;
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
  if (
    !response.ok &&
    data &&
    ['join', 'accept', 'decline', 'leave', 'preview'].includes(
      path.split('/').pop()!,
    )
  ) {
    const error = await response.json().catch(() => null);
    throw new Error(
      error?.code === 'RESERVATION_UNAVAILABLE'
        ? error.message
        : response.status === 403
          ? 'Confira o vínculo e se há um acompanhante autorizado confirmado.'
          : 'Reserva ou convite indisponível. Confira o código e o acompanhante e atualize a lista.',
    );
  }
  if (!response.ok)
    throw new Error(
      response.status === 409
        ? 'Registro já existente. Atualize a lista.'
        : response.status === 400
          ? 'Confira o código e os dados informados.'
          : response.status === 403
            ? 'Ação não permitida. Verifique o acesso e a situação do vínculo.'
            : response.status === 404
              ? 'Código indisponível ou sem opções elegíveis.'
              : 'Não foi possível concluir. Atualize e tente novamente.',
    );
  return response.json();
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

  return (
    <>
      <form
        onSubmit={(e) => {
          const data = values(e);
          const person = pending.find(
            (p) => p.accountId === data.accountId,
          )?.name;
          if (
            window.confirm(
              'Registrar ' +
                bands[band as keyof typeof bands] +
                ' para ' +
                person +
                '? A classificação não pode ser alterada nesta tela.' +
                (band === 'ADULT'
                  ? ''
                  : ' Isso remove telefone e foto em todas as congregações e pode suspender participações.'),
            )
          )
            save('age', data);
        }}
      >
        <h3>Verificar idade</h3>
        <p>
          Contas próprias a partir dos 12 anos. A classificação vale em todas as
          congregações.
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
              </option>
            ))}
          </select>
        </label>
        {band && (
          <>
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
            <button className="button" disabled={!pending.length}>
              Registrar faixa etária
            </button>
          </>
        )}
      </form>
      <details>
        <summary>Cadastrar criança de até 11 anos sem login</summary>
        <form
          onSubmit={(e) =>
            save('dependent', { ...values(e), ageBand: 'MINOR' })
          }
        >
          <label>
            Nome do dependente
            <input required name="name" maxLength={120} />
          </label>
          <button className="button">Cadastrar dependente</button>
        </form>
      </details>
      <form
        onSubmit={(e) => {
          const data = values(e);
          const id = data.guardianId!.trim();
          if (
            window.confirm(
              'Confirma que a conta de final ' +
                id.slice(-8) +
                ' pertence ao responsável legal adulto de ' +
                minors.find((p) => p.personId === data.personId)?.name +
                '? O acesso será imediato.',
            )
          )
            save('link', { ...data, guardianId: id, guardianAgeBand: 'ADULT' });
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
                        p.accountId &&
                        p.accountId !== accountId &&
                        (!p.age_band || p.age_band === 'ADULT'),
                    )
                    .map((p) => (
                      <option value={p.accountId!} key={p.accountId}>
                        {p.name} · {p.accountId!.slice(-8)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <button className="button">Vincular responsável</button>
          </>
        ) : (
          <p>Cadastre ou classifique um menor para iniciar o vínculo.</p>
        )}
      </form>
    </>
  );
}
function ChildParticipation({
  link,
  csrf,
  save,
}: {
  link: Link;
  csrf: string;
  save: Save;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function preview(e: FormEvent<HTMLFormElement>) {
    const body = {
      linkId: link.id,
      reservationId: values(e).reservationId!.trim(),
    };
    setLoading(true);
    setError('');
    try {
      const details = await request(base(link.groupId) + 'preview', csrf, body);
      if (
        window.confirm(
          'Confirmar a participação de ' +
            link.name +
            ' em ' +
            slot(details) +
            ' por ' +
            details.duration +
            'h?',
        )
      )
        save('join', body, link.groupId);
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : 'Não foi possível consultar a reserva.',
      );
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <h4>Participação de {link.name}</h4>
      <details>
        <summary>Receber convites</summary>
        <label>
          Código do dependente
          <input
            readOnly
            value={link.dependentId!}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
        <p>Compartilhe somente com quem vai enviar o convite na congregação.</p>
      </details>
      {!link.schedule.length && <p>Sem convites ou participações em aberto.</p>}
      {link.schedule.map((s) => (
        <article key={s.id}>
          <strong>
            {slot(s)} · {s.duration}h de duração
          </strong>
          {s.confirmed ? (
            <>
              <span>Participação confirmada</span>
              <button
                className="button outline"
                onClick={() => {
                  if (
                    window.confirm(
                      'Retirar ' +
                        link.name +
                        ' desta reserva e liberar a vaga?',
                    )
                  )
                    save(
                      'leave',
                      { linkId: link.id, reservationId: s.id },
                      link.groupId,
                    );
                }}
              >
                Retirar participação
              </button>
            </>
          ) : (
            s.invitationId && (
              <>
                <span>Convite pendente</span>
                <button
                  className="button"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Confirmar a participação de ' +
                          link.name +
                          ' em ' +
                          slot(s) +
                          '?',
                      )
                    )
                      save(
                        'accept',
                        { linkId: link.id, invitationId: s.invitationId! },
                        link.groupId,
                      );
                  }}
                >
                  Aceitar convite
                </button>
                <button
                  className="button outline"
                  onClick={() => {
                    if (
                      window.confirm(
                        'Recusar este convite para ' + link.name + '?',
                      )
                    )
                      save(
                        'decline',
                        { linkId: link.id, invitationId: s.invitationId! },
                        link.groupId,
                      );
                  }}
                >
                  Recusar convite
                </button>
              </>
            )
          )}
        </article>
      ))}
      <details>
        <summary>Participar de uma vaga aberta</summary>
        <form onSubmit={preview}>
          <label>
            Código da reserva
            <input
              required
              name="reservationId"
              disabled={loading}
              autoComplete="off"
            />
          </label>
          <small>
            Peça o código nos detalhes da reserva. É necessário um acompanhante
            autorizado já confirmado.
          </small>
          <button className="button" disabled={loading}>
            {loading ? 'Consultando…' : 'Revisar participação'}
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      </details>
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function authorize(e: FormEvent<HTMLFormElement>) {
    const companionId = values(e).companionId!.trim();
    const body = { linkId: link.id, companionId };
    setLoading(true);
    setError('');
    try {
      const result = await request(
        base(link.groupId) + 'companion',
        csrf,
        body,
      );
      const label = (result.name || 'Conta') + ' · ' + companionId.slice(-8);
      if (
        window.confirm(
          'Autorizar ' +
            label +
            ' a acompanhar ' +
            (link.name || 'este dependente') +
            ' em todas as reservas desta congregação até você retirar a autorização?',
        )
      )
        save('authorize', body, link.groupId);
    } catch {
      setError(
        'Confira o código. O acompanhante precisa ser um adulto verificado e ativo nesta congregação.',
      );
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      {link.dependentId && (
        <ChildParticipation link={link} csrf={csrf} save={save} />
      )}
      <form onSubmit={authorize}>
        <label>
          Código da conta do acompanhante
          <input
            required
            name="companionId"
            autoComplete="off"
            disabled={loading}
          />
        </label>
        <small>
          Peça o código ao adulto em Minha conta → Dependentes. A autorização
          vale para todas as reservas desta congregação até ser retirada. O
          adulto precisa estar confirmado no grupo.
        </small>
        <button className="button" disabled={loading}>
          {loading ? 'Consultando…' : 'Autorizar acompanhante'}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      {!link.dependentId &&
        link.schedule.map((s) => (
          <p key={s.id}>
            {s.confirmed ? 'Participação confirmada' : 'Convite pendente'} ·{' '}
            {slot(s)}
          </p>
        ))}
      <h4>Histórico de autorizações</h4>
      {!link.grants.length && <p>Nenhuma autorização registrada.</p>}
      {link.grants.map((g) => (
        <p key={g.grantId}>
          {g.standing ? 'Todas as reservas' : slot(g)} ·{' '}
          {g.companion || 'Conta'} · {g.reference} ·{' '}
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
                    'Retirar autorização? Participações sem outro acompanhante autorizado serão suspensas.',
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
      setMessage('Alteração registrada.');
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
                Compartilhe em particular com o administrador para ser
                responsável ou com o responsável legal para ser acompanhante.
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
                    : 'Aguardando conferência administrativa'}
                </p>
                {group &&
                  !l.verified_at &&
                  (l.guardian_id === data.accountId ? (
                    <p>Outro administrador deve validar seu vínculo.</p>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (
                          window.confirm(
                            'Confirma a maioridade e a representação legal desta pessoa?',
                          )
                        )
                          save('verify', {
                            linkId: l.id,
                            guardianAgeBand: 'ADULT',
                          });
                      }}
                    >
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
