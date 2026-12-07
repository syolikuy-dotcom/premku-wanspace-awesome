import Link from 'next/link';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import { Badge } from '@/components/ui';
import { rupiah, dateLong, dateTime, rupiahLoose } from '@/shared/format';

import { ssr } from '@/server/ssr';
import type { DashboardProps } from '@/shared/types';

export const getServerSideProps = ssr('dashboard');
const N = (n: number) => new Intl.NumberFormat('id-ID').format(n);

export default function Dashboard(props: DashboardProps) {
  const { user, since, lastLogin, spent, ok, waiting, recent, stats } = props;
  return (
    <Layout {...props} metaTitle="Dashboard" desc="Ringkasan akun, saldo, dan pesanan terbaru kamu." noindex>
      <div className="wallet-hero">
        <div>
          <div className="wh-kicker">
            Halo, {user.name} · Member sejak {dateLong(since)}
          </div>
          <div className="wh-bal">{rupiah(user.balance)}</div>
        </div>
        <div className="acts">
          <Link href="/products" className="btn btn-white">
            <Icon n="bag" size={16} />
            Belanja produk
          </Link>
          <Link href="/deposit" className="btn btn-ghost">
            <Icon n="wallet" size={16} />
            Deposit saldo
          </Link>
        </div>
      </div>

      <div className="g4">
        <div className="card stat">
          <div className="lab">
            <span className="chip c-green">
              <Icon n="check" />
            </span>
            Pesanan sukses
          </div>
          <div className="v">{N(ok)}</div>
          <div className="s">Terkirim otomatis</div>
        </div>
        <div className="card stat">
          <div className="lab">
            <span className="chip c-orange">
              <Icon n="clock" />
            </span>
            Menunggu bayar
          </div>
          <div className="v">{N(waiting)}</div>
          <div className="s">
            <Link href="/orders?status=pending" className="lnk">
              Cek tagihan
            </Link>
          </div>
        </div>
        <div className="card stat">
          <div className="lab">
            <span className="chip c-purple">
              <Icon n="receipt" />
            </span>
            Total belanja
          </div>
          <div className="v">{rupiahLoose(spent)}</div>
          <div className="s">Akumulasi transaksi</div>
        </div>
        <div className="card stat">
          <div className="lab">
            <span className="chip c-blue">
              <Icon n="shield" />
            </span>
            Login terakhir
          </div>
          <div className="v stat-sm-v">{lastLogin ? dateTime(lastLogin) : '-'}</div>
          <div className="s">
            <Link href="/account" className="lnk">
              Keamanan akun
            </Link>
          </div>
        </div>
      </div>

      <div className="g2 asym">
        <div className="card">
          <div className="row between mb-16">
            <h2 style={{ margin: 0 }}>Pesanan terbaru</h2>
            <Link href="/orders" className="btn btn-line btn-sm">
              Semua pesanan
            </Link>
          </div>
          {recent.length ? (
            recent.map((o) => (
              <Link href={`/orders/${o.orderNo}`} className="row-item" key={o.orderNo}>
                <div className="row" style={{ gap: 12, flexWrap: 'nowrap', minWidth: 0 }}>
                  <span className={`chip ${o.status === 'success' ? 'c-green' : o.status === 'pending' ? 'c-orange' : 'c-blue'}`}>
                    <Icon n={o.status === 'success' ? 'check' : o.status === 'pending' ? 'clock' : 'bag'} />
                  </span>
                  <div className="t">
                    {o.product}
                    <small>
                      Akun instan × {o.qty} · {dateTime(o.createdAt)}
                    </small>
                  </div>
                </div>
                <div className="right">
                  <b className="num">{rupiah(o.total)}</b>
                  <br />
                  <Badge status={o.status} />
                </div>
              </Link>
            ))
          ) : (
            <div className="empty">
              Belum ada pesanan. <Link href="/products">Mulai belanja</Link>
            </div>
          )}
        </div>

        <div className="card">
          <h2>Aktivitas komunitas</h2>
          {[
            ['Total pelanggan', N(stats.users)],
            ['Bergabung hari ini', N(stats.today)],
            ['Sedang online', N(stats.online)],
            ['Produk terjual', N(stats.sold)],
          ].map(([l, v]) => (
            <div className="row-item" key={l}>
              <span className="muted">{l}</span>
              <b className="num">{v}</b>
            </div>
          ))}
        </div>
      </div>
    </Layout>
  );
}
