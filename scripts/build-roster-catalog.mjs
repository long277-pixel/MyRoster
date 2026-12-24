import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const [inputPath, outputPath, mode] = process.argv.slice(2);
assert(inputPath && outputPath && (!mode || mode === '--check'),
  'Usage: node scripts\\build-roster-catalog.mjs <evidence.json> <catalog.js> [--check]');
const { effectiveFrom, pages, displayFamilies = {} } = JSON.parse(readFileSync(inputPath, 'utf8'));

function monday(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  assert(parsed.getUTCDay() === 1 && parsed.toISOString().slice(0, 10) === value, `Invalid Monday: ${value}`);
  return parsed.getTime();
}

function toMinutes(value) {
  assert(/^\d+:[0-5]\d$/.test(value), `Invalid duration: ${value}`);
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function toHours(minutes) {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}

function reconcile(rows, printedDays, printedHours, adjustment) {
  const sum = rows.reduce(([hours, days], [h, d]) => [hours + toMinutes(h), days + d], [0, 0]);
  assert.equal(sum[0], toMinutes(adjustment?.hours ?? printedHours), 'Worked hours');
  if (printedDays !== '') {
    const expectedDays = adjustment?.days ?? Number(printedDays);
    assert(Number.isInteger(expectedDays) && expectedDays >= 0, `Invalid day total: ${printedDays}`);
    assert.equal(sum[1], expectedDays, 'Worked days');
  }
  if (adjustment?.hours !== undefined) assert(adjustment.hoursReason, 'Missing approved hours rationale');
  if (adjustment?.days !== undefined) assert(adjustment.daysReason, 'Missing approved days rationale');
}

monday(effectiveFrom);
const families = new Map();
const sources = new Set();
let verifiedWeeks = 0;
let verifiedSubtotals = 0;

for (const { source, page, anchor, columns } of pages) {
  assert(!sources.has(`${source}:${page}`) && columns.length, `Missing or repeated source page: ${source} ${page}`);
  sources.add(`${source}:${page}`);
  const anchorTime = monday(anchor);
  for (const { printedLine, family, lines, weeks, subtotals } of columns) {
    const context = `${source} page ${page}, ${printedLine}`;
    try {
      assert(family && lines.length && new Set(lines).size === lines.length, 'Invalid target line mapping');
      assert(weeks.length === 9 || weeks.length === 12, 'Invalid source page length');
      const target = families.get(family) ?? { anchor, lines: new Map() };
      families.set(family, target);
      const offset = (anchorTime - monday(target.anchor)) / (7 * 86400000);
      assert(Number.isInteger(offset) && offset >= 0, `Invalid source page offset: ${offset}`);
      const rows = weeks.map(([printedMinutes, printedDays, printedHours, adjustment], index) => {
        assert(Array.isArray(printedMinutes) && printedMinutes.length === 7, `Week ${index + 1} needs seven daily cells`);
        const daily = [...printedMinutes];
        for (const [key, [original, corrected, reason]] of Object.entries(adjustment?.daily ?? {})) {
          assert(/^[0-6]$/.test(key) && reason, 'Invalid approved daily correction');
          assert.equal(daily[key], original, 'Approved correction no longer matches source');
          daily[key] = corrected;
        }
        assert(daily.every(value => Number.isInteger(value) && value >= 0 && value <= 1440),
          `Invalid daily minutes in week ${index + 1}`);
        const row = [toHours(daily.reduce((sum, minutes) => sum + minutes, 0)),
          daily.filter(minutes => minutes > 0).length, daily.slice(5).some(minutes => minutes > 0)];
        assert(printedDays !== '', `Missing printed count in week ${index + 1}`);
        reconcile([row], printedDays, printedHours, adjustment);
        return row;
      });
      verifiedWeeks += rows.length;
      for (const line of lines) {
        const prior = target.lines.get(line) ?? [];
        assert.equal(prior.length, offset, `Missing or overlapping weeks for ${line}`);
        target.lines.set(line, [...prior, ...rows]);
      }
      const assembled = target.lines.get(lines[0]);
      const seenSubtotals = new Set();
      for (const [week, size, printedDays, printedHours, adjustment] of subtotals) {
        const end = offset + week;
        assert([2, 4, 9, 18].includes(size) && week > 0 && week <= rows.length && size <= end,
          `Invalid ${size}-week subtotal ending in week ${end}`);
        assert(!seenSubtotals.has(`${end}:${size}`), 'Duplicate subtotal');
        seenSubtotals.add(`${end}:${size}`);
        reconcile(assembled.slice(end - size, end), printedDays, printedHours, adjustment);
        verifiedSubtotals++;
      }
      const requiredSubtotals = weeks.length === 12 ? [[4, 4], [8, 4], [12, 4]]
        : [[offset + 9, 9], ...(offset ? [[18, 18]] : [])];
      for (const [end, size] of requiredSubtotals) {
        assert(seenSubtotals.has(`${end}:${size}`), `Missing ${size}-week subtotal ending in week ${end}`);
      }
    } catch (error) {
      throw new Error(`${context}: ${error.message}`, { cause: error });
    }
  }
}

const output = [
  '// Generated by scripts/build-roster-catalog.mjs. Do not edit by hand.',
  'const EFFECTIVE_ROSTER_DATA = {',
  `  effectiveFrom: ${JSON.stringify(effectiveFrom)},`,
  '  templates: {'
];
for (const [key, { anchor, lines }] of families) {
  const cycleLength = lines.values().next().value.length;
  assert([12, 18].includes(cycleLength), `Incomplete cycle for ${key}`);
  output.push(`    ${JSON.stringify(key)}: {`,
    `      anchorDate: ${JSON.stringify(anchor)}, cycleLengthWeeks: ${cycleLength},`);
  if (displayFamilies[key]) output.push(`      displayFamily: ${JSON.stringify(displayFamilies[key])},`);
  output.push('      lines: {');
  for (const [line, rows] of lines) {
    assert.equal(rows.length, cycleLength, `Incomplete cycle for ${key} ${line}`);
    const objects = rows.map(([hoursWorked, daysWorked, weekendWorked]) => ({ hoursWorked, daysWorked, weekendWorked }));
    output.push(`        ${JSON.stringify(line)}: ${JSON.stringify(objects)},`);
  }
  output.push('      },', '    },');
}
output.push('  },', '};', '');
const content = output.join('\n');

if (mode === '--check') {
  assert.equal(readFileSync(outputPath, 'utf8').replace(/\r\n/g, '\n'), content, 'Generated roster catalog is out of date');
} else {
  writeFileSync(outputPath, content);
}
console.log(`Reconciled ${verifiedWeeks} source line-weeks and ${verifiedSubtotals} subtotals across ${sources.size} pages.`);
