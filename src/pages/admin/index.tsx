import { useState } from 'react';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import { AdminTabs } from '@/components/adminUi';
import { Alert, Badge, ConfirmButton } from '@/components/ui';
import type { Msg } from '@/components/ui';
import { api } from '@/shared/api-client';
import { rupiah, dateTime, rupiahLoose } from '@/shared/format';

import { ssr } from '@/server/ssr';
import type { AdminHomeProps } from '@/shared/types';

export const getServerSideProps = ssr('adminHome');
const SUP: Record<string, [string, string]> = {
  ok: ['Normal', 'b-ok'],
  degraded: ['Terbatas / lambat', 'b-warn'],
  down: ['Gangguan (down)', 'b-bad'],
  auth: ['Kunci/IP ditolak', 'b-bad'],
  unconfigured: ['Belum dikonfigurasi', 'b-warn'],
};
const N = (n: number) => new Intl.NumberFormat('id-ID').format(n);

export default function AdminHome(props: AdminHomeProps) {
  const { revenue, ok, inflight, attn, amReview, stats, health } = props;
  const sup = health.supplier;
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [m, setM] = useState<Msg | null>(null);

  const act = async (key: string, url: string, okMsg: string) => {
    if (busy) return;
    setBusy(key);
    setM(null);
    try {
      await api(url);
      setM({ k: 'success', t: okMsg });
      router.replace(router.asPath, undefined, { scroll: false });
    } catch (e) {
      setM({ k: 'danger', t: e.message });
    } finally {
      setBusy('');
    }
  };

  return (
    <Layout {...props} metaTitle="Admin" desc="Panel admin: ringkasan sistem." noindex>
      <AdminTabs />
      {m && <Alert kind={m.k}>{m.t}</Alert>}

      <div className="g4">
        <div className="card stat">
          <div className="lab">
            <span className="chip c-green">
              <Icon n="wallet" />
            </span>
            Saldo Premku
          </div>
          <div className="v">{sup.saldo != null ? rupiah(sup.saldo) : 'N/A'}</div>
          <div className="s">
            {health.lowBalance
              ? `Menipis (batas ${rupiah(health.threshold)})`
              : sup.saldo == null && sup.lastError
                ? `Gagal cek: ${sup.lastError}`
                : 'Auto-refund bila saldo habis'}
          </div>
        </div>
        <div className="card stat">
          <div className="lab">
            <span className="chip c-blue">
              <Icon n="receipt" />
            </span>
            Omzet sukses
          </div>
          <div className="v">{rupiahLoose(revenue)}</div>
          <div className="s">{N(ok)} pesanan selesai</div>
        </div>
        <div className="card stat">
          <div className="lab">
            <span className="chip c-orange">
              <Icon n="refresh" />
            </span>
            Sedang diproses
          </div>
          <div className="v">{inflight}</div>
          <div className="s">Dibayar, menunggu kirim</div>
        </div>
        <div className="card stat">
          <div className="lab">
            <span className="chip c-purple">
              <Icon n="users" />
            </span>
            Pelanggan
          </div>
          <div className="v">{N(stats.users)}</div>
          <div className="s">{stats.online} sedang online</div>
        </div>
      </div>

      <div className="card">
        <div className="ch ctr">
          <h2>Kesehatan sistem</h2>
          <button
            className="btn btn-soft btn-sm"
            aria-label="Cek sekarang"
            title="Cek sekarang"
            disabled={!!busy}
            onClick={() => act('health', '/api/admin/health', 'Status diperbarui.')}
          >
            <Icon n="refresh" size={15} />
            <span className="btn-txt">Cek sekarang</span>
          </button>
        </div>
        <div className="hl">
          <div className="hi">
            <div className="hk">Premku API</div>
            <div className="hv">
              <span className={`badge ${SUP[sup.state][1]}`}>{SUP[sup.state][0]}</span>
            </div>
            <div className="hs">
              {sup.state === 'ok'
                ? sup.lastOkAt
                  ? `Terakhir sehat ${dateTime(sup.lastOkAt)}`
                  : 'Siap menerima request'
                : `${sup.lastError || '-'} · ${sup.failures} gagal${sup.breakerOpen ? ' · breaker aktif' : ''}`}
            </div>
          </div>
          <div className="hi">
            <div className="hk">Pesanan macet (&gt; {health.stuck.minutes} mnt)</div>
            <div className="hv">
              <span className={`badge ${health.stuck.total ? 'b-bad' : 'b-ok'}`}>{health.stuck.total} tertahan</span>
            </div>
            <div className="hs">{health.stuck.total ? health.stuck.rows.slice(0, 3).map((r) => r.no).join(', ') : 'Tidak ada antrean macet'}</div>
          </div>
          <div className="hi">
            <div className="hk">Worker</div>
            <div className="hv">
              <span className={`badge ${health.worker.stale ? 'b-bad' : 'b-ok'}`}>{health.worker.stale ? 'Macet' : 'Berjalan'}</span>
            </div>
            <div className="hs">{health.worker.lastTickAt ? `Detak ${dateTime(health.worker.lastTickAt)}` : 'Serverless / Cron mode'}</div>
          </div>
          <div className="hi">
            <div className="hk">Email alert</div>
            <div className="hv">
              <span className={`badge ${health.smtp && health.alertRecipients ? 'b-ok' : 'b-warn'}`}>
                {health.smtp ? `${health.alertRecipients} penerima` : 'SMTP belum diisi'}
              </span>
            </div>
            <div className="hs">{health.alerts.filter((a) => a.state === 'firing').map((a) => a.key).join(', ') || 'Tidak ada alert aktif'}</div>
          </div>
          <div className="hi">
            <div className="hk">2FA admin</div>
            <div className="hv">
              <span className={`badge ${health.admins.with2fa === health.admins.total ? 'b-ok' : 'b-warn'}`}>
                {health.admins.with2fa}/{health.admins.total} aktif
              </span>
            </div>
            <div className="hs">{health.admins.with2fa === health.admins.total ? 'Semua admin aktif 2FA' : 'Aktifkan di menu Akun saya'}</div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Perlu perhatian</h2>
        {attn.length ? (
          <div className="tw">
            <table className="t">
              <thead>
                <tr>
                  <th>Pesanan</th>
                  <th>Pembeli</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {attn.map((o) => (
                  <tr key={o.order_no}>
                    <td>
                      <span className="mono">{o.order_no}</span>
                      <br />
                      <small className="muted">
                        {o.product_name} · {dateTime(o.created_at)}
                      </small>
                      {o.fail_reason ? (
                        <>
                          <br />
                          <small className="pre">{o.fail_reason}</small>
                        </>
                      ) : null}
                    </td>
                    <td>@{o.username}</td>
                    <td className="num">{rupiah(o.total)}</td>
                    <td>
                      <Badge status={o.status} />
                    </td>
                    <td>
                      <div className="grid-actions">
                        {['paid', 'processing'].includes(o.status) && (
                          <>
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={!!busy}
                              onClick={() => act(o.order_no, `/api/admin/orders/${o.order_no}/retry`, 'Dicoba kirim ulang.')}
                            >
                              Coba lagi
                            </button>
                            <ConfirmButton
                              label="Refund"
                              confirmLabel="Ya, refund"
                              disabled={!!busy}
                              onConfirm={() => act(`r${o.order_no}`, `/api/admin/orders/${o.order_no}/refund`, 'Di-refund ke saldo.')}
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
        ) : (
          <div className="empty">Tidak ada pesanan yang tertahan.</div>
        )}
      </div>

      <div className="card">
        <h2>Order AM dicek admin</h2>
        {amReview.length ? (
          <div className="tw">
            <table className="t">
              <thead>
                <tr>
                  <th>Pesanan</th>
                  <th>Pembeli</th>
                  <th>Total</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {amReview.map((o) => (
                  <tr key={o.order_no}>
                    <td>
                      <span className="mono">{o.order_no}</span>
                      <br />
                      <small className="muted">
                        {o.kind} {o.email || ''} · {dateTime(o.created_at)}
                      </small>
                    </td>
                    <td>@{o.username}</td>
                    <td className="num">{rupiah(o.total)}</td>
                    <td>
                      <ConfirmButton
                        label="Refund"
                        confirmLabel="Ya, refund"
                        disabled={!!busy}
                        onConfirm={() => act(o.order_no, `/api/admin/am/${o.order_no}/refund`, 'Di-refund ke saldo.')}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">Tidak ada order AM yang menunggu peninjauan.</div>
        )}
      </div>
    </Layout>
  );
}
