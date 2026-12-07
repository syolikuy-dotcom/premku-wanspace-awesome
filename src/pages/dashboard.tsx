import Link from 'next/link';
import { motion } from 'framer-motion';
import Layout from '@/components/Layout';
import Icon from '@/components/Icon';
import { Badge } from '@/components/ui';
import { rupiah, dateLong, dateTime, rupiahLoose } from '@/shared/format';

import { ssr } from '@/server/ssr';
import type { DashboardProps } from '@/shared/types';

export const getServerSideProps = ssr('dashboard');
const N = (n: number) => new Intl.NumberFormat('id-ID').format(n);
const EASE = [0.16, 1, 0.3, 1] as const;

export default function Dashboard(props: DashboardProps) {
  const { user, since, lastLogin, spent, ok, waiting, recent, stats } = props;
  return (
    <Layout {...props} metaTitle="Dashboard" desc="Ringkasan akun, saldo, dan pesanan terbaru kamu." noindex>
      <motion.div
        className="wallet-hero"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: EASE }}
      >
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
      </motion.div>

      <div className="g4">
        <motion.div
          className="card stat"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, delay: 0.04, ease: EASE }}
          whileHover={{ y: -3 }}
        >
          <div className="lab">
            <span className="chip c-green">
              <Icon n="check" />
            </span>
            Pesanan sukses
          </div>
          <div className="v">{N(ok)}</div>
          <div className="s">Terkirim otomatis</div>
        </motion.div>
        <motion.div
          className="card stat"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, delay: 0.08, ease: EASE }}
          whileHover={{ y: -3 }}
        >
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
        </motion.div>
        <motion.div
          className="card stat"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, delay: 0.12, ease: EASE }}
          whileHover={{ y: -3 }}
        >
          <div className="lab">
            <span className="chip c-purple">
              <Icon n="receipt" />
            </span>
            Total belanja
          </div>
          <div className="v">{rupiahLoose(spent)}</div>
          <div className="s">Akumulasi transaksi</div>
        </motion.div>
        <motion.div
          className="card stat"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.26, delay: 0.16, ease: EASE }}
          whileHover={{ y: -3 }}
        >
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
        </motion.div>
      </div>

      <div className="g2 asym">
        <motion.div
          className="card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.14, ease: EASE }}
        >
          <div className="row between mb-16">
            <h2 style={{ margin: 0 }}>Pesanan terbaru</h2>
            <Link href="/orders" className="btn btn-line btn-sm">
              Semua pesanan
            </Link>
          </div>
          {recent.length ? (
            recent.map((o, idx) => (
              <motion.div
                key={o.orderNo}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: 0.16 + idx * 0.03, ease: EASE }}
              >
                <Link href={`/orders/${o.orderNo}`} className="row-item">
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
              </motion.div>
            ))
          ) : (
            <div className="empty">
              Belum ada pesanan. <Link href="/products">Mulai belanja</Link>
            </div>
          )}
        </motion.div>

        <motion.div
          className="card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.18, ease: EASE }}
        >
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
        </motion.div>
      </div>
    </Layout>
  );
}
