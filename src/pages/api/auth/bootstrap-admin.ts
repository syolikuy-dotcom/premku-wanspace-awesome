import { route } from '@/server/http/api';
import * as auth from '@/server/auth/auth';
import * as bootstrap from '@/server/auth/bootstrap-admin';
import { lim } from '@/server/http/limits';
import { audit } from '@/server/core/audit';
import { ok } from '@/server/http/http';
import { z, fields } from '@/server/http/validate';

export const config = { api: { bodyParser: false } };

const schema = z.object({
  username: fields.username,
  email: fields.email,
  password: fields.password,
  confirm: z.string(),
}).strict().refine((o) => o.password === o.confirm, {
  message: 'Konfirmasi password tidak cocok.',
  path: ['confirm'],
});

export default route({ method: 'POST', limits: [lim.register] }, async (req, res) => {
  const d = schema.parse(req.body);
  const id = await bootstrap.claimFirstAdmin({ username: d.username, email: d.email, password: d.password });
  await auth.startSession(req, res, id, 'admin');
  await audit(id, 'bootstrap_admin', req);
  ok(res, { redirect: '/admin' }, 201);
});
