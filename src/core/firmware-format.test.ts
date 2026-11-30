// The exact lines firmware/test/test_core asserts the box writes must parse in the app.
import { expect, it } from 'vitest';
import { analyze } from './analyze';
import { parseLogCsv } from './csv';

it('parses the firmware CSV output', () => {
  const p = parseLogCsv(
    [
      '# device=BOX-1A2B,log_id=9f3a11c0,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0',
      'seq,utc,t1,t2,t3,batt_v,state,clock',
      '1,2026-11-20T08:00:00Z,4.31,4.12,4.40,4.48,NORMAL,ok',
      '2,2026-11-20T08:02:00Z,4.33,,-0.50,,ALARM,est',
      '', // firmware ends every line with \r\n via println
    ].join('\r\n'),
  );
  expect(p.header).toMatchObject({ device: 'BOX-1A2B', logId: '9f3a11c0', intervalS: 120 });
  expect(p.readings[1]).toMatchObject({ t: [4.33, null, -0.5], battV: null, state: 'ALARM' });
  expect(analyze(p.readings, p.header).excursions).toHaveLength(1);
});
