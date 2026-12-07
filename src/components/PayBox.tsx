import Icon from './Icon';
import { ConfirmButton, CopyIcon } from './ui';
import { rupiah, dateTime } from '@/shared/format';

interface Props {
  qr: string | null;
  amountDue: number;
  uniqueCode: number | null;
  expiresAt: string | null;
  onCheck: () => void;
  onCancel: () => void;
  busy: boolean;
  cancelLabel: string;
}

export default function PayBox({ qr, amountDue, uniqueCode, expiresAt, onCheck, onCancel, busy, cancelLabel }: Props) {
  return (
    <div className="card paybox qr-wrap">
      <h2>Selesaikan pembayaran QRIS</h2>
      <p className="muted small">Scan kode QR di bawah memakai e-wallet atau aplikasi perbankan pilihanmu.</p>
      {qr ? <img className="qr" src={qr} alt="Kode QRIS untuk pembayaran" width="248" height="248" /> : null}
      <p className="muted small">Total tagihan tepat</p>
      <div className="amount-row">
        <div className="amount-big">{rupiah(amountDue)}</div>
        <CopyIcon text={String(amountDue)} label="Salin nominal (angka saja)" />
      </div>
      <p className="hint">
        Termasuk kode unik <b>{rupiah(uniqueCode)}</b> · Batas waktu <b>{dateTime(expiresAt)}</b>
      </p>
      <p className="hint">Status diperiksa otomatis tiap beberapa detik tanpa perlu muat ulang halaman.</p>
      <div className="row mt-16" style={{ justifyContent: 'center' }}>
        <button className="btn btn-primary" onClick={onCheck} disabled={busy}>
          <Icon n="refresh" size={16} />
          Cek status pembayaran
        </button>
        <ConfirmButton label={cancelLabel} confirmLabel="Ya, batalkan" onConfirm={onCancel} disabled={busy} />
      </div>
    </div>
  );
}
