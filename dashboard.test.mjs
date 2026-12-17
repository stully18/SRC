import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { neonConfig } from '@neondatabase/serverless'
import dashboard from './api/dashboard.js'
import { sale } from './production.mjs'

const fake = { member:'0012', rep:'ab', last:'0003', batch:'01', invoice:'02', sequence:'03',
  amount:'12.09', brand:'Visa', receipt:'2026-03-08T01:59', first:'Test', lastName:'Member', membership:'Pool Only' }
const parse = changes => sale(new URLSearchParams({...fake, ...changes}))
test('required receipt fields, exact cents and DST', () => {
  for (const key of Object.keys(fake)) assert.throws(() => parse({[key]:''}))
  for (const amount of ['1.234','0','-1','1e2','21474836.48']) assert.throws(() => parse({amount}))
  assert.throws(() => parse({last:'12345'}))
  assert.throws(() => parse({receipt:'2026-03-08T02:10'}))
  assert.equal(parse({amount:'0.29'}).cents,29)
  const receipt = '2026-11-01T01:30'
  assert.equal(parse({receipt}).receipt.offset,'-04:00')
  for (const membership of ['Full-Time Undergraduate','Full-Time Graduate']) {
    const free = parse({membership, amount:'', brand:'', last:'', batch:'', sequence:'', invoice:''})
    assert.equal(free.cents,0)
    assert.equal(free.brand,undefined)
  }
  assert.equal(parse({membership:'Guest Affiliated',amount:'99.99'}).cents,500)
  assert.throws(() => parse({membership:'Guest Affiliated',member:''}))
  assert.throws(() => parse({membership:'Full-Time Undergraduate',member:''}))
  const guest = parse({membership:'Guest Not Affiliated',member:'',amount:''})
  assert.equal(guest.member,null)
  assert.equal(guest.cents,1500)
})

test('shared-password gate, sign in, sale, daily report, member CSV and logout', async t => {
  Object.assign(process.env,{ DASHBOARD_PASSWORD:'fake-password',
    DATABASE_URL:'postgresql://fake:fake@ep-example.us-east-2.aws.neon.tech/neondb', W2W_API_KEY:'', W2W_ASSIGNED_SHIFT_URL:'' })
  delete process.env.VERCEL
  const server = createServer(dashboard)
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  const base = 'http://127.0.0.1:'+server.address().port
  const call = (path, cookie='', data, from=base) => fetch(base+path,{ redirect:'manual',
    headers:{cookie,origin:from}, method:data?'POST':'GET', body:data && new URLSearchParams(data) })
  const queries = []
  neonConfig.fetchFunction = async (_,opts) => {
    const query = JSON.parse(opts.body)
    queries.push(query)
    if (query.queries) return Response.json({results:query.queries.map(() => ({fields:[], rows:[]}))})
    const names = 'member_number rep_initials card_brand card_last_four batch_number sequence_number invoice_number sale_amount_cents transaction_at entered_at id report_date_text first_name last_name membership_type payment_method source source_document source_row'.split(' ')
    const manual = ['0012','AB','Visa','0003','01','03','02','1209','2026-03-08 06:59:00+00','2026-03-09 08:10:00+00','9007199254740993',null,null,null,null,null,'Manual receipt',null,null]
    const dpr = ['0023',null,null,null,null,null,null,'0',null,'2026-03-09 08:10:00+00',null,'2026-03-08','Fake','Student','Undergraduate','Free','DPR','8 March.xlsx','Sales!8']
    const refund = [...dpr]
    refund[7] = '-100'
    refund[15] = 'AMEX (0004)'
    return Response.json({fields:names.map((name,i)=>({name,dataTypeID:i===7?23:i===10?20:i===8||i===9?1184:25})),
      rows:/INSERT|DELETE/.test(query.query)?[]:query.query.includes('activity_day') && query.params.includes('2026-03-08') ? [manual,dpr,refund] : [manual]})
  }
  for (const path of ['/','/employees','/pay-periods','/history','/production','/production?csv=1','/production?suggest=00','/api/dashboard?_dashboard=production&csv=1','/api/dashboard']) {
    assert.match(await (await call(path,'src_session=old')).text(),/name="username"/)
  }
  assert.equal((await call('/production','',fake)).status,401)
  const login = await call('/','',{username:'src',password:'fake-password'})
  assert.equal(login.status,303)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal((await call('/production', '', {action:'delete-sale',id:'1'})).status,401)
  assert.equal((await call('/production',cookie,{action:'delete-sale',id:'1'},'https://other.example')).status,403)
  assert.equal(queries.length,0)
  assert.match(await (await call('/',cookie)).text(),/Shift board/)
  const history = await (await call('/history?week=2026-03-08',cookie)).text()
  const slots = [...history.matchAll(/class="week-time">([^<]+)<\/th>/g)].map(match => match[1])
  assert.equal(slots.length, 31 * 3)
  assert.equal(slots[0], '6:30 AM–7:00 AM')
  assert.equal(slots[30], '9:30 PM–10:00 PM')
  assert.match(history, /6:30 AM–7:00 AM<\/th><td><ul><li><strong>Jamie/)
  assert.match(history, /12:00 PM–12:30 PM<\/th><td><ul><li><strong>Morgan/)
  const saved = await call('/production',cookie,fake)
  assert.equal(saved.headers.get('location'),'/production?day=2026-03-08')
  assert.deepEqual(queries[0].params,['0012','AB','Visa','0003','01','03','02','1209','2026-03-08T06:59:00Z','false','2026-03-08','Test','Member','Pool Only'])
  assert.match(queries[0].query,/WITH saved_receipt[\s\S]*INSERT INTO public.production_transactions[\s\S]*INSERT INTO public.dpr_entries/)
  const report = await (await call('/production?day=2026-03-08',cookie)).text()
  assert.match(report,/Mar 8, 2026, 1:59 AM/)
  assert.doesNotMatch(report, /Second 1 a\.m\.|06:59:00\+00/)
  assert.match(report,/3 entries · <strong>\$11.09 net/)
  assert.match(report,/1 paid · 1 refunds · 1 zero-dollar/)
  assert.match(report,/Undergraduate/)
  assert.match(report,/<th>Member number<\/th><th>First name<\/th><th>Last name<\/th><th>Membership type<\/th><th>Amount \(\$\)<\/th><th>Rep initials<\/th>/)
  assert.match(report,/<th>Payment method<\/th><th>Last four<\/th>/)
  assert.doesNotMatch(report,/<th>Card<\/th>|AMEX \(0004\)/)
  assert.match(report,/<td>Visa<\/td><td>0003<\/td>/)
  assert.match(report,/<td>AMEX<\/td><td>0004<\/td>/)
  assert.match(report,/<tr><td>0023<\/td><td>Fake<\/td><td>Student<\/td><td>Undergraduate<\/td><td>0\.00<\/td><td><\/td><td>2026-03-08<\/td><td>Free<\/td>/)
  assert.doesNotMatch(report,/<th>(Saved \(ET\)|Source document|Source row)<\/th>|8 March\.xlsx|Sales!8/)
  assert.equal((report.match(/>Delete receipt</g) ?? []).length,1)
  assert.match(queries[1].query,/America\/New_York/)
  assert.match(queries[1].query,/LEFT JOIN public.production_transactions p ON p.id = d.receipt_id/)
  assert.match(queries[1].query,/NOT EXISTS \(SELECT 1 FROM public.dpr_entries d WHERE d.receipt_id = p.id\)/)
  const csv = await (await call('/api/dashboard?_dashboard=production&member=0012&csv=1',cookie)).text()
  assert.match(csv,/"0012","AB","Visa","0003"/)
  assert.match(csv,/"Saved \(ET\)".*"Source document","Source row"/)
  assert.deepEqual(queries[2].params,['0012','0012','0012'])
  assert.match(queries[2].query,/member_number = \$1/)
  assert.match(report,/Are you sure you want to delete this transaction/)
  assert.match(report,/value="9007199254740993"/)
  assert.equal((await call('/production',cookie,{action:'delete-sale',id:'9223372036854775808'})).status,400)
  assert.equal(queries.length,3)
  const deleted = await call('/production?member=0012',cookie,{action:'delete-sale',id:'9007199254740993'})
  assert.equal(deleted.headers.get('location'),'/production?member=0012')
  assert.match(queries[3].queries[0].query,/DELETE FROM public.dpr_entries/)
  assert.match(queries[3].queries[1].query,/DELETE.*WHERE id = \$1::bigint/)
  assert.deepEqual(queries[3].queries[1].params,['9007199254740993'])
  assert.match((await call('/',cookie,{action:'sign-out'})).headers.get('set-cookie'),/Max-Age=0/)
  const suggestions = await call('/production?suggest=00',cookie)
  assert.deepEqual(await suggestions.json(), ['0012'])
  assert.match(queries[4].query, /strpos.*member_number/)
  assert.ok(queries[4].params.every(value => value === '00'))
  assert.match(report,/<option data-free>Full-Time Undergraduate<\/option>/)
  const {amount, brand, last, batch, sequence, invoice, ...identity} = fake
  const free = await call('/production',cookie,{...identity,membership:'Full-Time Graduate'})
  assert.equal(free.status,303)
  assert.match(queries[5].query,/INSERT INTO public.dpr_entries/)
  assert.doesNotMatch(queries[5].query,/production_transactions/)
  delete process.env.DASHBOARD_PASSWORD
  assert.equal((await call('/',cookie)).status,503)
})
