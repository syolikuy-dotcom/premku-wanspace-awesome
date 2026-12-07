import { useEffect, useState } from 'react';
import Link from 'next/link';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import PayBox from '@/components/PayBox';
import { AccountList, Alert, Badge, CopyIcon } from '@/components/ui';
import { api } from '@/shared/api-client';
import usePoll from '@/shared/usePoll';
import { rupiah, dateTime } from '@/shared/format';

import { ssr } from '@/server/ssr';
import type { OrderProps } from '@/shared/types';

export const getServerSideProps = ssr('order');
const LIVE = ['pending', 'paid', 'processing'];

export default function OrderPage(props: OrderProps) {
  const [o, setO] = useState(props.order);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    setO(props.order);
    setErr('');
  }, [props.order]);
  usePoll(LIVE.includes(o.status), `/api/orders/${o.orderNo}`, setO, props.order);

  const check = async () => {
    setBusy(true);
    setErr('');
    try {
      setO(await api(`/api/orders/${o.orderNo}?force=1`, { method: 'GET' }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setErr('');
    try {
      setO(await api(`/api/orders/${o.orderNo}/cancel`));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const dl = `/api/orders/${o.orderNo}/download`;
  useEffect(() => {
    if (o.status !== 'success' || !o.accounts || !o.completedAt) return;
    if (Date.now() - new Date(o.completedAt).getTime() > 15 * 60e3) return;
    const key = `nivo_dl_${o.orderNo}`;
    try {
      if (localStorage.getItem(key) === '1') return;
      localStorage.setItem(key, '1');
    } catch {
      /* abaikan: best-effort */
    }
    const a = document.createElement('a');
    a.href = dl;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [o.status, o.accounts, o.completedAt, o.orderNo, dl]);

  return (
    <Layout {...props} metaTitle="Status transaksi" desc="Status pesanan dan akun yang sudah kamu beli." noindex>
      <div className="row between">
        <div>
          <div className="idrow">
            <h1>{o.orderNo}</h1>
            <CopyIcon text={o.orderNo} label="Salin nomor pesanan" />
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            {dateTime(o.createdAt)} · <Badge status={o.status} />
          </p>
        </div>
        <Link href="/orders" className="btn btn-line btn-sm">
          Semua pesanan
        </Link>
      </div>

      {o.status === 'pending' && <Alert kind="success">Pesanan dibuat. Selesaikan pembayaran sebelum batas waktu.</Alert>}
      <Alert kind="danger">{err}</Alert>
      {o.note && <Alert kind={o.status === 'failed' ? 'warning' : 'info'}>{o.note}</Alert>}

      <div className="g2 asym">
        <div>
          {o.status === 'pending' && o.qr ? (
            <PayBox
              qr={o.qr}
              amountDue={o.amountDue}
              uniqueCode={o.uniqueCode}
              expiresAt={o.expiresAt}
              onCheck={check}
              onCancel={cancel}
              busy={busy}
              cancelLabel="Batalkan pesanan"
            />
          ) : o.status === 'success' && o.accounts ? (
            <div className="card">
              <div className="row between mb-16">
                <h2 style={{ margin: 0 }}>Akun kamu</h2>
                <a href={dl} download className="btn btn-soft btn-sm">
                  <Icon n="download" size={16} />
                  Unduh .txt
                </a>
              </div>
              <AccountList accounts={o.accounts} />
              <p className="hint">Berkas .txt juga dapat diunduh ulang kapan saja lewat tombol di atas.</p>
            </div>
          ) : (
            <div className="card">
              <h2>Status pesanan</h2>
              <p className="muted" style={{ marginBottom: 0 }}>
                {LIVE.includes(o.status)
                  ? 'Pesanan sedang diproses oleh sistem dan akan otomatis diperbarui di halaman ini.'
                  : 'Transaksi ini telah selesai diproses.'}
              </p>
            </div>
          )}
        </div>

        <div className="card">
          <h2>Rincian transaksi</h2>
          <div className="row-item">
            <div className="t">
              {o.product}
              <small>Akun instan × {o.qty}</small>
            </div>
            <span className="num">{rupiah(o.unitPrice * o.qty)}</span>
          </div>
          <div className="sum total">
            <span>Total</span>
            <span>{rupiah(o.total)}</span>
          </div>
          <div className="sum">
            <span className="muted">Metode pembayaran</span>
            <span>{o.method === 'qris' ? 'QRIS / gateway' : 'Saldo akun'}</span>
          </div>
        </div>
      </div>
    </Layout>
  );
}
