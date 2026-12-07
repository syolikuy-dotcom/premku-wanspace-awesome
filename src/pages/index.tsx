import Link from 'next/link';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import { ProductGrid } from '@/components/ProductCard';
import { faqLd, organizationLd, websiteLd } from '@/shared/seo';

import { ssr } from '@/server/ssr';
import type { HomeProps } from '@/shared/types';
import type { IconName } from '@/components/Icon';

const STEPS: [string, string, string][] = [
  ['01.', 'Pilih produk', 'Temukan aplikasi atau layanan di katalog lalu tentukan jumlahnya.'],
  ['02.', 'Bayar via QRIS atau saldo', 'Scan kode QRIS dari e-wallet/m-banking apa saja atau pakai saldo akun.'],
  ['03.', 'Terima akun otomatis', 'Detail akun langsung muncul di halaman pesanan dalam hitungan detik.'],
];

export const getServerSideProps = ssr('home');

const FAQ = [
  ['Berapa lama produk dikirim?', 'Produk akun instan dikirim otomatis begitu pembayaran terkonfirmasi, biasanya dalam hitungan detik. Hasilnya muncul di halaman pesanan dan tersimpan di menu Pesanan saya.'],
  ['Bagaimana cara membayar?', 'Pilih QRIS lalu scan lewat e-wallet atau m-banking, atau pakai saldo akun yang kamu isi lewat menu Deposit. Status pembayaran dicek otomatis, tidak perlu refresh.'],
  ['Bagaimana kalau pesanan gagal?', 'Kalau pesanan tidak bisa diproses, dana otomatis dikembalikan ke saldo akunmu. Kamu bisa memakainya untuk membeli produk lain.'],
  ['Apakah ada garansi?', 'Garansi mengikuti keterangan di halaman tiap produk. Baca deskripsinya sebelum membeli.'],
];

const FMT = new Intl.NumberFormat('id-ID');
const CAT_CHIPS: [IconName, string][] = [
  ['layers', 'c-blue'],
  ['bolt', 'c-green'],
  ['shield', 'c-purple'],
  ['box', 'c-orange'],
  ['bag', 'c-green'],
];

export default function Home(props: HomeProps) {
  const { site, stats, popular, categories = [], user } = props;
  const cards: [IconName, string, string, number, string][] = [
    ['bag', 'c-green', 'Produk terjual', stats.sold, 'dari semua pesanan sukses'],
    ['receipt', 'c-blue', 'Transaksi sukses', stats.trx, 'selesai dan terkirim'],
    ['users', 'c-purple', 'Pelanggan', stats.users, `+${stats.today} hari ini`],
    ['pulse', 'c-orange', 'Sedang online', stats.online, 'dalam 10 menit terakhir'],
  ];
  const topCats = categories.slice(0, 5);

  return (
    <Layout
      {...props}
      metaTitle={`${site.name} – ${site.tagline}`}
      desc={`${site.name} adalah toko produk digital premium: aplikasi premium, akun instan, dan tools kreator dengan harga bersahabat. Bayar via QRIS atau saldo, akun langsung terkirim otomatis.`}
      canonical="/"
      ld={[organizationLd(site), websiteLd(site), faqLd(FAQ as [string, string][])]}
    >
      <div className="wrap">
        <section aria-label="Pengenalan toko">
          <div className="hero-split">
            <div className="hero-copy">
              <span className="kicker">Pengiriman otomatis 24/7</span>
              <h1>
                {site.name}: {site.tagline}
              </h1>
              <p className="lead">
                Aplikasi premium, akun instan, dan tools kreator dengan harga transparan. Pembayaran QRIS terverifikasi otomatis tanpa tunggu admin.
              </p>
              <form className="searchbar" action="/products" method="get" role="search">
                <Icon n="search" size={18} />
                <input name="q" placeholder="Cari produk, misalnya Spotify atau Canva" maxLength={60} aria-label="Cari produk" />
                <button className="btn btn-primary btn-sm" type="submit">
                  Cari
                </button>
              </form>
              <div className="hero-actions">
                <Link href="/products" className="btn btn-primary">
                  Jelajahi katalog <Icon n="arrow" size={16} />
                </Link>
                {user ? (
                  <Link href="/dashboard" className="btn btn-line">
                    Buka dashboard
                  </Link>
                ) : (
                  <Link href="/register" className="btn btn-line">
                    Daftar gratis
                  </Link>
                )}
              </div>
              <div className="hero-meta-line">
                <span>Bayar QRIS &amp; saldo</span>
                <span aria-hidden="true">·</span>
                <span>Akun terkirim instan</span>
                <span aria-hidden="true">·</span>
                <span>Refund saldo otomatis bila gagal</span>
              </div>
            </div>

            <div className="hero-bento">
              <div className="bento-pass">
                <div className="bento-pass-top">
                  <span>{site.name} Instant Pass</span>
                  <Icon n="bolt" size={20} />
                </div>
                <div className="bento-pass-main">
                  <h2>Otomatis dalam hitungan detik</h2>
                  <p>Bayar sekali, detail akun langsung muncul di layar dan siap unduh format .txt.</p>
                </div>
              </div>
              <div className="bento-pair">
                <Link href="/am" className="bento-tile violet" style={{ textDecoration: 'none' }}>
                  <span className="bt-label">Tools kreator</span>
                  <span className="bt-val">Alight Motion</span>
                  <span className="bt-sub">Order eceran &amp; bulk gen →</span>
                </Link>
                <Link href="/products" className="bento-tile" style={{ textDecoration: 'none' }}>
                  <span className="bt-label">Katalog aktif</span>
                  <span className="bt-val">{FMT.format(popular.length)}+ Item</span>
                  <span className="bt-sub">Stok &amp; harga real-time →</span>
                </Link>
              </div>
            </div>
          </div>

          {site.notice ? <div className="notice">{site.notice}</div> : null}
        </section>

        {topCats.length > 0 && (
          <div className="cat-strip" aria-label="Kategori cepat">
            {topCats.map((cat, idx) => {
              const [ic, color] = CAT_CHIPS[idx % CAT_CHIPS.length];
              return (
                <Link key={cat} href={`/products?category=${encodeURIComponent(cat)}`} className="cat-tile">
                  <span className={`chip ${color}`}>
                    <Icon n={ic} />
                  </span>
                  <b>{cat}</b>
                </Link>
              );
            })}
            <Link href="/products" className="cat-tile">
              <span className="chip c-dark">
                <Icon n="grid" />
              </span>
              <b>Semua</b>
            </Link>
          </div>
        )}

        <div className="strip">
          {cards.map(([ic, c, l, v, s]) => (
            <div className="card stat" key={l}>
              <div className="lab">
                <span className={`chip ${c}`}>
                  <Icon n={ic} />
                </span>
                {l}
              </div>
              <div className="v">{FMT.format(v)}</div>
              <div className="s">{s}</div>
            </div>
          ))}
        </div>

        <section className="sec">
          <div className="sec-row">
            <div>
              <div className="sec-title">
                <Icon n="layers" size={20} />
                <h2>Produk populer</h2>
              </div>
              <p className="sub">Stok dan harga disinkronkan secara otomatis.</p>
            </div>
            <Link href="/products" className="sec-link">
              Lihat semua <Icon n="arrow" size={15} />
            </Link>
          </div>
          {popular.length ? <ProductGrid items={popular} /> : <div className="card empty">Produk belum tersedia. Silakan cek lagi nanti.</div>}
        </section>

        <section className="sec">
          <div className="sec-row">
            <div>
              <div className="sec-title">
                <Icon n="bolt" size={20} />
                <h2>Cara belanja</h2>
              </div>
              <p className="sub">Tiga langkah cepat dari pilih produk sampai akun siap dipakai.</p>
            </div>
          </div>
          <ol className="steps">
            {STEPS.map(([num, t, d]) => (
              <li key={t}>
                <span className="step-num">{num}</span>
                <h3>{t}</h3>
                <p>{d}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="sec faq">
          <div className="sec-row">
            <div>
              <div className="sec-title">
                <Icon n="shield" size={20} />
                <h2>Pertanyaan umum</h2>
              </div>
              <p className="sub">Informasi penting seputar pengiriman dan pembayaran.</p>
            </div>
          </div>
          {FAQ.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>

        {!user && (
          <section className="sec">
            <div className="cta-band">
              <h2>Siap mulai belanja lebih praktis?</h2>
              <p>Buat akun gratis dalam hitungan detik dan nikmati checkout instan dengan QRIS maupun saldo.</p>
              <Link href="/register" className="btn btn-lg">
                Daftar gratis <Icon n="arrow" size={17} />
              </Link>
            </div>
          </section>
        )}
      </div>
    </Layout>
  );
}
