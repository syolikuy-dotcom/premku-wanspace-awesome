import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import { ProductImg, Qty } from '@/components/ui';
import { rupiah } from '@/shared/format';
import { breadcrumbLd, clip, originOf, productLd } from '@/shared/seo';

import { ssr } from '@/server/ssr';
import type { ProductProps } from '@/shared/types';

export const getServerSideProps = ssr('product');

export default function ProductPage(props: ProductProps) {
  const { product: p } = props;
  const router = useRouter();
  const [qty, setQty] = useState(1);
  const buy = () => router.push(`/checkout?p=${encodeURIComponent(p.slug)}&qty=${qty}`);
  return (
    <Layout
      {...props}
      metaTitle={`Beli ${p.name}`}
      desc={clip(
        `Beli ${p.name} di ${props.site.name} hanya ${rupiah(p.price)}. ${p.description || 'Akun instan dikirim otomatis setelah pembayaran.'}`,
        160,
      )}
      keywords={`${p.name.toLowerCase()}, beli ${p.name.toLowerCase()}, ${p.category.toLowerCase()}, nivo premium, akun premium`}
      canonical={`/products/${p.slug}`}
      ogType="product"
      ogImage={p.image}
      ld={[
        productLd(props.site, p),
        breadcrumbLd(originOf(props.site), [
          ['Beranda', '/'],
          ['Katalog', '/products'],
          [p.name, `/products/${p.slug}`],
        ]),
      ]}
    >
      <div className="wrap sec" style={{ paddingTop: 0 }}>
        <nav className="crumb" aria-label="Breadcrumb">
          <Link href="/">Beranda</Link>
          <span aria-hidden="true">/</span>
          <Link href="/products">Katalog</Link>
          <span aria-hidden="true">/</span>
          <span>{p.name}</span>
        </nav>

        <div className="pd">
          <ProductImg src={p.image} name={p.name} logoFit />
          <div>
            <div className="card">
              <div className="muted small" style={{ marginBottom: 6 }}>
                {p.category} · {p.available ? 'Tersedia' : 'Habis'}
              </div>
              <h1 style={{ marginBottom: 14 }}>{p.name}</h1>

              <div className="pd-metrics">
                <div className="pd-metric">
                  <b>{rupiah(p.price)}</b>
                  <span>Harga satuan</span>
                </div>
                <div className="pd-metric">
                  <b>{p.available ? `${p.stock} unit` : 'Habis'}</b>
                  <span>Stok tersedia</span>
                </div>
                <div className="pd-metric">
                  <b>Instan</b>
                  <span>Kirim otomatis</span>
                </div>
              </div>

              <p className="lbl">Pilih varian</p>
              <label className="vopt">
                <input type="radio" name="variant" defaultChecked readOnly />
                <span className="row-grow">
                  <b>Akun instan</b>
                  <br />
                  <small className="muted">Dikirim otomatis setelah pembayaran terkonfirmasi</small>
                </span>
                <b>{rupiah(p.price)}</b>
              </label>

              <div className="row between my-14">
                <span className="lbl lbl-inline">Jumlah pembelian</span>
                <Qty value={qty} max={Math.max(1, Math.min(50, p.stock))} onChange={setQty} />
              </div>

              <div className="sum total" style={{ marginBottom: 14 }}>
                <span>Subtotal</span>
                <span>{rupiah(p.price * qty)}</span>
              </div>

              <button className="btn btn-primary btn-block btn-lg" onClick={buy} disabled={!p.available}>
                {p.available ? (
                  <>
                    Beli sekarang <Icon n="arrow" size={17} />
                  </>
                ) : (
                  'Stok habis'
                )}
              </button>
            </div>

            <div className="card">
              <h2>Deskripsi &amp; ketentuan</h2>
              <p className="pre muted" style={{ marginBottom: 0 }}>
                {p.description || 'Belum ada deskripsi untuk produk ini.'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
}
