'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

type Tenant = { id: string; name: string };
type Membership = { tenant: Tenant };
type Plan = { id: string; name: string; priceCents: number; includedUses: number };
type Dashboard = Tenant & {
  role: string;
  subscription: { id: string; status: string; plan: Plan } | null;
  usage: { metric: string; _sum: { quantity: number } }[];
  invoices: { id: string; amountCents: number; createdAt: string }[];
  audit: { id: string; action: string; target: string }[];
};

const api = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

async function request<T>(path: string, token: string, body?: object): Promise<T> {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(', ') : data.message);
  return data;
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section><h2>{title}</h2>{children}</section>;
}

export default function Home() {
  const [token, setToken] = useState('');
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [active, setActive] = useState('');
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [message, setMessage] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [snapshotRevision, setSnapshotRevision] = useState(-1);

  useEffect(() => {
    fetch(api + '/plans').then(response => response.json()).then(setPlans).catch(() => {});
  }, []);

  useEffect(() => {
    if (!token) return;
    let current = true;
    request<Membership[]>('/tenants', token).then(items => {
      if (!current) return;
      setMemberships(items);
      setActive(previous => items.some(item => item.tenant.id === previous) ? previous : items[0]?.tenant.id ?? '');
    }).catch(error => { if (current) setMessage(error.message); });
    return () => { current = false; };
  }, [token, revision]);

  useEffect(() => {
    if (!token || !active) return;
    let current = true;
    request<Dashboard>('/tenants/' + active, token).then(data => {
      if (!current) return;
      setDashboard(data);
      setSnapshotRevision(revision);
    }).catch(error => { if (current) setMessage(error.message); });
    return () => { current = false; };
  }, [token, active, revision]);

  async function act(operation: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await operation(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Request failed'); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>, operation: (fields: FormData) => Promise<void>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void act(async () => {
      await operation(fields);
      form.reset();
    });
  }

  const current = dashboard?.id === active && snapshotRevision === revision ? dashboard : null;
  const manager = current?.role === 'OWNER' || current?.role === 'ADMIN';
  const tenantPath = '/tenants/' + active;
  const refresh = () => setRevision(value => value + 1);

  return <main>
    <header>
      <div className="wordmark"><span aria-hidden="true">B</span> BillForge</div>
      {token && <button className="secondary" disabled={busy} onClick={() => void act(async () => {
        await request('/auth/logout', token, {});
        setToken(''); setActive(''); setMemberships([]); setDashboard(null); setInviteToken('');
      })}>Sign out</button>}
    </header>
    <div className="hero">
      <p className="kicker">BILLING WORKSPACE</p>
      <h1>{current?.name ?? 'Billing, by organization.'}</h1>
      <p>Manage subscriptions, track usage, and review billing activity in one workspace.</p>
    </div>
    {message && <p className="notice" role="alert">{message}</p>}
    {!token ? <Card title={register ? 'Create your account' : 'Sign in'}>
      <form onSubmit={event => submit(event, async fields => {
        const result = await request<{ token: string }>(register ? '/auth/register' : '/auth/login', '', {
          email: fields.get('email'), password: fields.get('password'),
        });
        setToken(result.token);
      })}>
        <label>Email<input name="email" type="email" required /></label>
        <label>Password<input name="password" type="password" minLength={12} required /></label>
        <button disabled={busy}>{register ? 'Create account' : 'Sign in'}</button>
        <button className="secondary" type="button" onClick={() => setRegister(!register)}>{register ? 'Use existing account' : 'Create an account'}</button>
      </form>
    </Card> : <>
      {memberships.length > 0 && <label className="switcher">Organization<select value={active} onChange={event => {
        setInviteToken(''); setActive(event.target.value);
      }}>{memberships.map(({ tenant }) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}</select></label>}
      {current && <div className="grid">
        <Card title="Subscription">
          {current.subscription ? <>
            <p className="metric">{current.subscription.plan.name}</p>
            <p>{current.subscription.status} · {money(current.subscription.plan.priceCents)} per month</p>
            {manager && current.subscription.status !== 'CANCELED' && <button className="secondary" disabled={busy} onClick={() => void act(async () => {
              await request(tenantPath + '/subscriptions/' + current.subscription?.id + '/cancel', token, {});
              refresh();
            })}>Cancel subscription</button>}
          </> : <>
            <p>No subscription yet.</p>
            {manager && plans.map(plan => <button className="plan" key={plan.id} disabled={busy} onClick={() => void act(async () => {
              await request(tenantPath + '/subscriptions', token, { planId: plan.id });
              refresh();
            })}>{plan.name} · {money(plan.priceCents)}/mo</button>)}
          </>}
        </Card>
        <Card title="Metered usage">
          {current.usage.length === 0 ? <p>No usage recorded.</p> : current.usage.map(row => <p key={row.metric}>{row.metric.replace('_', ' ')} <strong>{row._sum.quantity}</strong></p>)}
          {current.role !== 'VIEWER' && <form onSubmit={event => submit(event, async fields => {
            await request(tenantPath + '/usage', token, {
              metric: fields.get('metric'), quantity: Number(fields.get('quantity')), idempotencyKey: crypto.randomUUID(),
            });
            refresh();
          })}>
            <label>Metric<select name="metric"><option value="api_calls">API calls</option><option value="seats">Seats</option></select></label>
            <label>Quantity<input name="quantity" type="number" min="1" max="1000000" defaultValue="1" required /></label>
            <button disabled={busy}>Record usage</button>
          </form>}
        </Card>
        <Card title="Invoices">
          {current.invoices.length === 0 ? <p>No invoices yet.</p> : <ul>{current.invoices.map(invoice => <li key={invoice.id}>{new Date(invoice.createdAt).toLocaleDateString()} <strong>{money(invoice.amountCents)}</strong></li>)}</ul>}
        </Card>
        <Card title="Audit log">
          <ul>{current.audit.map(entry => <li key={entry.id}>{entry.action} <small>{entry.target}</small></li>)}</ul>
        </Card>
        {manager && <Card title="Invite a teammate">
          <form onSubmit={event => submit(event, async fields => {
            const result = await request<{ token: string }>(tenantPath + '/invites', token, { email: fields.get('email'), role: fields.get('role') });
            setInviteToken(result.token);
            refresh();
          })}>
            <label>Invitee email<input name="email" type="email" required /></label>
            <label>Role<select name="role"><option>MEMBER</option><option>VIEWER</option><option>ADMIN</option></select></label>
            <button disabled={busy}>Create invite</button>
          </form>
          {inviteToken && <label>Share this code with the invitee<input readOnly value={inviteToken} onFocus={event => event.target.select()} /></label>}
        </Card>}
      </div>}
      <div className="grid">
        <Card title="Create an organization">
          <form onSubmit={event => submit(event, async fields => {
            const tenant = await request<Tenant>('/tenants', token, { name: fields.get('name'), slug: fields.get('slug') });
            setActive(tenant.id);
            setInviteToken('');
            refresh();
          })}>
            <label>Name<input name="name" maxLength={80} required /></label>
            <label>Slug<input name="slug" placeholder="acme-studio" maxLength={60} required /></label>
            <button disabled={busy}>Create organization</button>
          </form>
        </Card>
        <Card title="Join an organization">
          <form onSubmit={event => submit(event, async fields => {
            const result = await request<{ tenantId: string }>('/invites/accept', token, { token: fields.get('invite') });
            setActive(result.tenantId);
            setInviteToken('');
            refresh();
          })}>
            <label>Invite code<input name="invite" minLength={64} maxLength={64} required /></label>
            <button disabled={busy}>Accept invite</button>
          </form>
        </Card>
      </div>
    </>}
  </main>;
}
