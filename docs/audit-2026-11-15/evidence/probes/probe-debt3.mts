process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/phase4c.sqlite';
process.env.HARDWARE_DISABLED = '1';
import fs from 'fs';
const repo = '/home/admin/VibeCoding/JaziraERP';
const dbFile = process.env.DATABASE_PATH;
for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbFile + s); } catch {} }
const mod: any = await import(`file://${repo}/server/index.ts`);
const app = mod.default;
const dbMod: any = await import(`file://${repo}/server/db/index.ts`);
const db = dbMod.getDb();
const now = new Date().toISOString();
db.prepare(`INSERT INTO suppliers (id, name, created_at, updated_at) VALUES ('s1','F',?,?)`).run(now, now);
for (const [id, num] of [['st1', 'ST-1'], ['st2', 'ST-2']] as const) {
  db.prepare(`INSERT INTO supplier_debt_tickets (id, ticket_number, supplier_id, purchase_id, date, total_amount, remaining_amount, status, created_at, updated_at)
    VALUES (?, ?, 's1', NULL, '2026-08-01T10:00:00.000Z', 10, 10, 'UNPAID', ?, ?)`).run(id, num, now, now);
}
const server = app.listen(3124, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3124';
const post = async (p: string, b: any) => {
  const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const a = await post('/api/suppliers/s1/payments', { amount: 10, payment_method: 'Cheque', paper_number: 'CHQ-DUP-SUP', bank_name: 'BIAT', due_date: '2026-12-01' });
const b = await post('/api/suppliers/s1/payments', { amount: 10, payment_method: 'Cheque', paper_number: 'CHQ-DUP-SUP', bank_name: 'BIAT', due_date: '2026-12-01' });
console.log(JSON.stringify({
  a: a.status, b: b.status,
  papers: db.prepare("SELECT paper_number, amount, supplier_id FROM commercial_paper WHERE paper_number='CHQ-DUP-SUP'").all(),
  payments: db.prepare("SELECT COUNT(*) c FROM supplier_payments").get()
}, null, 2));
server.close();
process.exit(0);
