import Link from 'next/link';
import { motion } from 'framer-motion';
import Icon from './Icon';
import { ProductImg } from './ui';
import { rupiah } from '@/shared/format';
import { cn } from '@/shared/cn';
import type { ProductPub } from '@/shared/types';

const EASE = [0.16, 1, 0.3, 1] as const;

export function ProductCard({ p, index = 0 }: { p: ProductPub; index?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.08 }}
      transition={{ duration: 0.32, delay: Math.min(index, 7) * 0.04, ease: EASE }}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.985 }}
      style={{ height: '100%', minWidth: 0 }}
    >
      <Link href={`/products/${p.slug}`} className="pcard group">
        <div className="pcard-media">
          <ProductImg src={p.image} name={p.name} logoFit />
        </div>
        <div className="pbody">
          <div className="pmeta">
            <span>{p.category}</span>
            <span aria-hidden="true">·</span>
            <span className={cn(!p.available && 'pstock-out')}>
              {p.available ? `Stok ${p.stock}` : 'Habis'}
            </span>
          </div>
          <span className="nm">{p.name}</span>
          <div className="pr">
            <b>{rupiah(p.price)}</b>
            <span className="pr-go">
              {p.available ? 'Beli' : 'Detail'}
              <Icon n="arrow" size={14} />
            </span>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

export function ProductGrid({ items }: { items: ProductPub[] }) {
  return (
    <div className="pgrid">
      {items.map((p, idx) => (
        <ProductCard key={p.id} p={p} index={idx} />
      ))}
    </div>
  );
}
