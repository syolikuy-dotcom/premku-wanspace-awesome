import { useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import { AdminTabs } from '@/components/adminUi';
import { Alert, ConfirmButton } from '@/components/ui';
import type { Msg } from '@/components/ui';
import { api } from '@/shared/api-client';
import { rupiah, dateTime } from '@/shared/format';

import { ssr } from '@/server/ssr';
import type { AdminUsersProps, AdminUserRow } from '@/shared/types';

export const getServerSideProps = ssr('adminUsers');

interface Step { password: string; code: string }
const stepBody = (s: Step) => ({ password: s.password, ...(s.code.trim() ? { code: s.code.trim() } : {}) });

function Adjust({ u, done, step }: { u: AdminUserRow; done: () => void; step: Step }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [armed, setArmed] = useState(false);

  const n = parseInt(amount, 10);
  const validate = () => {
    if (!n) {
      setErr('Isi nominal (boleh negatif).');
      return false;
    }
    if (!step.password) {
      setErr('Isi password konfirmasi di kotak “Verifikasi admin” di atas tabel.');
      return false;
    }
    setErr('');
    return true;
  };

  const apply = async () => {
    if (busy || !validate()) return;
    setBusy(true);
    setErr('');
    try {
      await api(`/api/admin/users/${u.id}/balance`, { body: { amount: n, note, ...stepBody(step) } });
      setAmount('');
      setNote('');
      setArmed(false);
      done();
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    void apply();
  };

  return (
    <details className="sus">
      <summary className="btn btn-line btn-sm">Saldo</summary>
      <form onSubmit={onSubmit}>
        {err && <Alert>{err}</Alert>}
        <input
          className="input"
          value={amount}
          onChange={(e) => {
            setArmed(false);
            setAmount(e.target.value.replace(/[^\d-]/g, '').slice(0, 9));
          }}
          placeholder="Nominal, mis. 5000 atau -5000"
          inputMode="numeric"
          required
        />
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Catatan" maxLength={120} />
        {!armed ? (
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            Terapkan
          </button>
        ) : (
          <div className="confirm-inline">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {n > 0 ? `+${rupiah(n)}?` : `-${rupiah(Math.abs(n))}?`}
            </button>
            <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => setArmed(false)}>
              Batal
            </button>
          </div>
        )}
      </form>
    </details>
  );
}

export default function AdminUsers(props: AdminUsersProps) {
  const { rows, q, user: me } = props;
  const router = useRouter();
  const [m, setM] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => router.replace(router.asPath, undefined, { scroll: false });
  const [pw, setPw] = useState('');
  const [code, setCode] = useState('');
  const step: Step = { password: pw, code };

  const checkStep = (needStep: boolean) => {
    if (needStep && !pw) {
      setM({ k: 'danger', t: 'Isi password konfirmasi di kotak “Verifikasi admin” di atas tabel.' });
      return false;
    }
    return true;
  };

  const act = async (url: string, body: unknown, needStep = false) => {
    if (busy || !checkStep(needStep)) return;
    setBusy(true);
    setM(null);
    try {
      await api(url, { body: needStep ? { ...(body as object), ...stepBody(step) } : body });
      setCode('');
      setM({ k: 'success', t: 'Perubahan pengguna disimpan.' });
      refresh();
    } catch (e) {
      setM({ k: 'danger', t: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout {...props} metaTitle="Admin · Pengguna" desc="Panel admin: kelola pengguna." noindex>
      <AdminTabs />
      {m && <Alert kind={m.k}>{m.t}</Alert>}
      <div className="card admin-verify-card">
        <b>Verifikasi admin</b>{' '}
        <small className="muted">
          — dibutuhkan untuk mengubah saldo dan peran pengguna{me.twofa ? ' (password + kode 2FA)' : ' (password)'}.
        </small>
        <div className="tools mt-8" style={{ marginBottom: 0 }}>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={pw}
            onChange={(e) => setPw(e.target.value.slice(0, 128))}
            placeholder="Password kamu"
            aria-label="Password verifikasi admin"
          />
          {me.twofa && (
            <input
              className="input"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.slice(0, 24))}
              placeholder="Kode 2FA / kode pemulihan"
              aria-label="Kode 2FA admin"
            />
          )}
        </div>
      </div>
      <form className="tools" action="/admin/users" method="get">
        <input className="input" name="q" defaultValue={q} placeholder="Cari username atau email..." maxLength={60} aria-label="Cari pengguna" />
        <button className="btn btn-line">Cari</button>
      </form>
      <div className="card">
        <div className="tw">
          <table className="t">
            <thead>
              <tr>
                <th>Pengguna</th>
                <th>Saldo</th>
                <th>Peran</th>
                <th>Status</th>
                <th>Login terakhir</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>
                    <b>{u.name}</b>
                    <br />
                    <small className="muted">
                      @{u.username} · {u.email}
                    </small>
                  </td>
                  <td className="num">{rupiah(u.balance)}</td>
                  <td>
                    <span className="badge b-mute">{u.role}</span>
                  </td>
                  <td>
                    <span className={`badge ${u.status === 'active' ? 'b-ok' : 'b-bad'}`}>{u.status === 'active' ? 'Aktif' : 'Nonaktif'}</span>
                  </td>
                  <td className="small muted">{u.last_login_at ? dateTime(u.last_login_at) : '-'}</td>
                  <td>
                    <div className="grid-actions">
                      {u.id !== me.id && <Adjust u={u} done={() => { setCode(''); refresh(); }} step={step} />}
                      {u.id !== me.id && (
                        <>
                          <ConfirmButton
                            label={u.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                            confirmLabel={u.status === 'active' ? 'Ya, nonaktifkan' : 'Ya, aktifkan'}
                            className="btn btn-line btn-sm"
                            confirmClassName={u.status === 'active' ? 'btn btn-bad btn-sm' : 'btn btn-ok btn-sm'}
                            disabled={busy}
                            onConfirm={() => act(`/api/admin/users/${u.id}/status`, { status: u.status === 'active' ? 'disabled' : 'active' })}
                          />
                          <ConfirmButton
                            label={u.role === 'admin' ? 'Jadikan user' : 'Jadikan admin'}
                            confirmLabel={u.role === 'admin' ? 'Ubah ke user?' : 'Ubah ke admin?'}
                            className="btn btn-line btn-sm"
                            confirmClassName="btn btn-warn btn-sm"
                            disabled={busy}
                            beforeAsk={() => checkStep(true)}
                            onConfirm={() => act(`/api/admin/users/${u.id}/role`, { role: u.role === 'admin' ? 'user' : 'admin' }, true)}
                          />
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
