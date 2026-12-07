import Link from 'next/link';
import Icon from './Icon';
import { ProductImg } from './ui';
import { rupiah } from '@/shared/format';
import { cn } from '@/shared/cn';
import type { ProductPub } from '@/shared/types';

export function ProductCard({ p }: { p: ProductPub }) {
  return (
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
  );
}

export function ProductGrid({ items }: { items: ProductPub[] }) {
  return (
    <div className="pgrid">
      {items.map((p) => (
        <ProductCard key={p.id} p={p} />
      ))}
    </div>
  );
}
