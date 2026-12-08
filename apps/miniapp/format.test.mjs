import test from 'node:test';
import assert from 'node:assert/strict';
import { isSupported, SUPPORTED_LINES, fa, etaParts, etaText, arrivalState, arrivalText, clockLabel, asOfLabel, dayTypeLabel, confidenceLabel, distanceLabel, headingFor, summarizeBoard, lineLabel } from './format.js';

test('Persian digits and Arabic/ASCII mix', () => {
  assert.equal(fa(1405), '۱۴۰۵');
  assert.equal(fa('20:27'), '۲۰:۲۷');
});

test('ETA text: now, minutes, and a roll-friendly split', () => {
  assert.equal(etaText(0), 'در حال ورود');
  assert.equal(etaText(1), 'در حال ورود', 'one minute is the arriving state, never a countdown');
  assert.equal(etaText(2), '۲ دقیقه');
  assert.equal(etaText(3), '۳ دقیقه');
  assert.deepEqual(etaParts(12), { value: '۱۲', unit: 'دقیقه' });
  assert.deepEqual(etaParts(0), { value: 'در حال ورود', unit: '' });
  assert.deepEqual(etaParts(1), { value: 'در حال ورود', unit: '' });
});

test('clock and as_of labels keep the server time and say it is Tehran time', () => {
  assert.equal(clockLabel('20:28:28'), '۲۰:۲۸');
  assert.equal(clockLabel('20:28:28', { seconds: true }), '۲۰:۲۸:۲۸');
  assert.equal(asOfLabel('20:27:13'), '۲۰:۲۷ به وقت تهران');
  assert.equal(asOfLabel('20:27:13', { seconds: true }), '۲۰:۲۷:۱۳ به وقت تهران');
  assert.equal(asOfLabel(undefined), '');
});

test('day type and confidence labels are honest and tolerate unknown values', () => {
  assert.equal(dayTypeLabel('thursday'), 'برنامهٔ پنجشنبه');
  assert.equal(dayTypeLabel('friday'), 'برنامهٔ جمعه');
  assert.equal(dayTypeLabel('normal'), 'برنامهٔ روز عادی');
  assert.equal(dayTypeLabel('whatever'), '');
  assert.equal(confidenceLabel('official_sheet_phase').tone, 'ok');
  assert.equal(confidenceLabel('site_headway_assumed_phase').tone, 'warn');
  assert.equal(confidenceLabel('measured_phase').tone, 'ok');
  // Beta overlay classes are warnings, never "ok", and say what they are.
  assert.equal(confidenceLabel('generalized_observation_phase').tone, 'warn');
  assert.equal(confidenceLabel('sheet_derived_phase').tone, 'warn');
  assert.match(confidenceLabel('generalized_observation_phase').text, /برآورد/);
  assert.match(confidenceLabel('sheet_derived_phase').text, /برآورد/);
  assert.doesNotMatch(confidenceLabel('sheet_derived_phase').text + confidenceLabel('generalized_observation_phase').text, /رسمی|زنده|دقیق|تضمین/);
  assert.equal(confidenceLabel('???'), null);
});

test('distance is straight-line and rounded the way people say it', () => {
  assert.equal(distanceLabel(0.42), '۴۲۰ متر');
  assert.equal(distanceLabel(0.049), '۵۰ متر');
  assert.equal(distanceLabel(1.26), '۱٫۳ کیلومتر');
  assert.equal(distanceLabel(12), '۱۲ کیلومتر');
});

test('headings keep the API wording for terminal arrivals', () => {
  assert.equal(headingFor('غدیر'), 'به سمت غدیر');
  assert.equal(headingFor('ورودی از غدیر'), 'ورودی از غدیر');
});

test('line label', () => { assert.equal(lineLabel([1]), 'خط ۱'); assert.equal(lineLabel([1, 2]), 'خط ۱ و ۲'); assert.equal(lineLabel([]), ''); });

test('board summary takes the earliest train per direction, two directions at most', () => {
  const passes = [
    { toward: 'وکیل‌آباد', eta_min: 2 }, { toward: 'غدیر', eta_min: 3 }, { toward: 'وکیل‌آباد', eta_min: 3 },
    { toward: 'ورودی از غدیر', eta_min: 9 },
  ];
  assert.deepEqual(summarizeBoard({ passes }), [
    { heading: 'به سمت وکیل‌آباد', eta: 2, text: '۲ دقیقه' },
    { heading: 'به سمت غدیر', eta: 3, text: '۳ دقیقه' },
  ]);
  assert.deepEqual(summarizeBoard({ passes: [] }), []);
});

test('a station is supported when it is on line 1 or line 2 only', () => {
  assert.deepEqual(SUPPORTED_LINES, [1, 2]);
  assert.equal(isSupported({ lines: [1] }), true);
  assert.equal(isSupported({ lines: [2] }), true);
  assert.equal(isSupported({ lines: [1, 2] }), true);
  assert.equal(isSupported({ lines: [3] }), false);
  assert.equal(isSupported({ lines: [] }), false);
  assert.equal(isSupported({}), false);
  assert.equal(isSupported(undefined), false);
});

test('summaries name the line only when an interchange board mixes two lines', async () => {
  const { summarizeBoard } = await import('./format.js');
  const mixed = { passes: [
    { line: 1, toward: 'غدیر', eta_min: 2, service: 'A' },
    { line: 2, toward: 'طبرسی', eta_min: 5, service: null }] };
  assert.deepEqual(summarizeBoard(mixed).map(r => r.heading), ['به سمت غدیر · خط ۱', 'به سمت طبرسی · خط ۲']);
  const single = { passes: [{ line: 2, toward: 'طبرسی', eta_min: 5, service: null }] };
  assert.deepEqual(summarizeBoard(single).map(r => r.heading), ['به سمت طبرسی']);
});

test('arrival wording: 2 minutes is the smallest countdown, at most 60 s (or already due) is arriving', () => {
  for (const s of [-120, -1, 0, 1, 30, 45, 59, 60]) assert.deepEqual(arrivalState(s), { arriving: true, minutes: 0 }, `${s}s`);
  assert.deepEqual(arrivalState(61), { arriving: false, minutes: 2 });
  assert.deepEqual(arrivalState(120), { arriving: false, minutes: 2 });
  assert.deepEqual(arrivalState(121), { arriving: false, minutes: 3 });
  assert.equal(arrivalText(60), 'در حال ورود');
  assert.equal(arrivalText(61), 'حدود ۲ دقیقه');
  assert.equal(arrivalText(NaN), '');
  assert.equal(arrivalState(null), null);
});

test('a next train more than an hour away is told by its clock time, not «۳۵۱ دقیقه»', () => {
  const rows = summarizeBoard({ passes: [{ line: 2, toward: 'شهید فکوری', eta_min: 351, arrive: '06:15:30' }, { line: 2, toward: 'طبرسی', eta_min: 12, arrive: '00:36:00' }] });
  assert.deepEqual(rows.map(r => r.text), ['ساعت ۰۶:۱۵', '۱۲ دقیقه']);
});
