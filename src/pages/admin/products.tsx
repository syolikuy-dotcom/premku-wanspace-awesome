import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import { AdminTabs } from '@/components/adminUi';
import { Alert, ConfirmButton, Field } from '@/components/ui';
import type { Msg } from '@/components/ui';
import { api, uploadImage } from '@/shared/api-client';
import { rupiah } from '@/shared/format';

import { ssr } from '@/server/ssr';
import type { AdminProductsProps, AdminProductRow } from '@/shared/types';

export const getServerSideProps = ssr('adminProducts');

type FieldEl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function Row({ p }: { p: AdminProductRow }) {
  const [f, setF] = useState({
    name: p.name,
    category: p.category,
    description: p.description || '',
    price: String(p.price),
    active: p.active,
    price_locked: p.price_locked,
    image_url: p.image_url || '',
  });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [m, setM] = useState<Msg | null>(null);
  const set = (k: keyof typeof f) => (e: ChangeEvent<FieldEl>) =>
    setF((o) => ({ ...o, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setM(null);
    try {
      await api(`/api/admin/products/${p.id}`, { body: { ...f, price: parseInt(f.price, 10) || 0 } });
      setM({ k: 'success', t: 'Tersimpan.' });
    } catch (x) {
      setM({ k: 'danger', t: x.message });
    } finally {
      setBusy(false);
    }
  };

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setM(null);
    try {
      const url = await uploadImage(file);
      setF((o) => ({ ...o, image_url: url }));
      setM({ k: 'success', t: 'Gambar diunggah. Klik Simpan untuk menerapkan.' });
    } catch (x) {
      setM({ k: 'danger', t: x.message });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <details className="manage icard">
      <summary>
        <span>
          <b>{p.name}</b>{' '}
          <span className="muted small">
            · {rupiah(p.price)} · stok {p.stock} · modal {rupiah(p.cost)}
            {p.active ? '' : ' · nonaktif'}
          </span>
        </span>
        <Icon n="chevron" size={16} />
      </summary>
      <form className="inner" onSubmit={save}>
        {m && <Alert kind={m.k}>{m.t}</Alert>}
        <div className="fgrid">
          <Field id={`n${p.id}`} label="Nama">
            <input className="input" id={`n${p.id}`} value={f.name} onChange={set('name')} maxLength={160} required />
          </Field>
          <Field id={`c${p.id}`} label="Kategori">
            <input className="input" id={`c${p.id}`} value={f.category} onChange={set('category')} maxLength={60} required />
          </Field>
          <Field id={`p${p.id}`} label="Harga jual (Rp)">
            <input
              className="input"
              id={`p${p.id}`}
              inputMode="numeric"
              value={f.price}
              onChange={(e) => setF({ ...f, price: e.target.value.replace(/\D/g, '') })}
              required
            />
          </Field>
        </div>
        <Field id={`d${p.id}`} label="Deskripsi">
          <textarea className="textarea prose" id={`d${p.id}`} value={f.description} onChange={set('description')} maxLength={2000} />
        </Field>
        <Field id={`i${p.id}`} label="URL gambar" hint="HTTPS dari host yang diizinkan atau unggah lewat tombol di bawah.">
          <input className="input" id={`i${p.id}`} value={f.image_url} onChange={set('image_url')} maxLength={500} />
        </Field>
        <div className="upl upl-row">
          <div className={`upl-prev${f.image_url ? ' has' : ''}`}>
            {f.image_url ? <img src={f.image_url} alt={f.name} /> : <span className="upl-ini">{(f.name || '?').slice(0, 1).toUpperCase()}</span>}
          </div>
          <div className="upl-body">
            <b>Gambar produk</b>
            <p className="hint">PNG, JPG, atau WebP maksimal 2 MB.</p>
            <label className="btn btn-line btn-sm">
              <Icon n="upload" size={16} />
              {uploading ? 'Mengunggah…' : 'Pilih gambar'}
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} disabled={uploading} />
            </label>
          </div>
        </div>
        <label className="chk">
          <input type="checkbox" checked={f.active} onChange={set('active')} />
          Aktif (tampil di toko)
        </label>
        <label className="chk">
          <input type="checkbox" checked={f.price_locked} onChange={set('price_locked')} />
          Kunci harga (tidak ikut hitung ulang markup)
        </label>
        <button className="btn btn-primary btn-sm" disabled={busy || uploading}>
          {busy ? 'Menyimpan…' : 'Simpan perubahan'}
        </button>
      </form>
    </details>
  );
}

export default function AdminProducts(props: AdminProductsProps) {
  const { rows, q } = props;
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [m, setM] = useState<Msg | null>(null);

  const act = async (key: string, url: string, fmt: (o: any) => string) => {
    if (busy) return;
    setBusy(key);
    setM(null);
    try {
      const o = await api(url);
      setM({ k: 'success', t: fmt(o) });
      router.replace(router.asPath, undefined, { scroll: false });
    } catch (e) {
      setM({ k: 'danger', t: e.message });
    } finally {
      setBusy('');
    }
  };

  return (
    <Layout {...props} metaTitle="Admin · Produk" desc="Panel admin: kelola produk." noindex>
      <AdminTabs />
      {m && <Alert kind={m.k}>{m.t}</Alert>}
      <div className="tools">
        <form action="/admin/products" method="get" className="tools-search">
          <input className="input" name="q" defaultValue={q} placeholder="Cari produk..." maxLength={60} aria-label="Cari produk" />
          <button className="btn btn-line">Cari</button>
        </form>
        <button className="btn btn-primary" disabled={!!busy} onClick={() => act('s', '/api/admin/sync', (o) => `Sinkron selesai: ${o.count} produk.`)}>
          <Icon n="refresh" size={16} />
          {busy === 's' ? 'Menyinkron…' : 'Sinkron dari Premku'}
        </button>
        <ConfirmButton
          label="Hitung ulang harga"
          confirmLabel="Ya, hitung ulang"
          className="btn btn-line"
          confirmClassName="btn btn-warn"
          disabled={!!busy}
          onConfirm={() => act('r', '/api/admin/reprice', (o) => `${o.updated} harga diperbarui.`)}
        />
      </div>
      {rows.length ? rows.map((p) => <Row key={p.id} p={p} />) : <div className="card empty">Belum ada produk. Klik “Sinkron dari Premku”.</div>}
    </Layout>
  );
}
