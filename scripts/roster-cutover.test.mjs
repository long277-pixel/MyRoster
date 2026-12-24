import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const catalog = readFileSync(new URL('../roster-2027.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const startup = app.indexOf("document.getElementById('cycleStartDate').addEventListener");
assert(startup > 0, 'Could not isolate browser startup wiring');

function openApp(initialState) {
  let saved = initialState ? JSON.stringify(initialState) : null;
  const context = createContext({
    structuredClone,
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } },
    FileReader: class {
      readAsText(file) { this.result = file.contents; this.onload(); }
    },
    window: { alert: () => {} },
    console
  });
  const run = script => runInContext(script, context);
  run(catalog);
  run(app.slice(0, startup));
  run('render = saveState');
  return {
    run,
    read: script => JSON.parse(run(`JSON.stringify(${script})`)),
    select(family, line, startDate) {
      run(`handleWeekChange({target:{dataset:{startDate:${JSON.stringify(startDate)},field:'rosterLine'},
        value:encodeTemplateRosterValue(${JSON.stringify(family)},${JSON.stringify(line)})}})`);
    },
    restore(contents) {
      context.contents = contents;
      run('importStateFromJsonFile({contents})');
    },
    saved: () => saved
  };
}

function week(hoursWorked, daysWorked, weekendWorked) {
  return { hoursWorked, daysWorked, weekendWorked };
}

const before = '2027-01-25';
const after = '2027-02-01';

test('February cutover selects the correct catalog and follows both printed cycles', () => {
  const app = openApp();
  assert.equal(app.read('EFFECTIVE_ROSTER_DATA.effectiveFrom'), after);
  assert.deepEqual(app.read(`getRosterWeekTemplate('ALEXANDER', '1.1', '${before}')`), week('39:30', 4, false));
  assert.deepEqual(app.read(`getRosterWeekTemplate('ALEXANDER', '1.1', '${after}')`), week('47:45', 5, true));
  assert.deepEqual(app.read("getRosterWeekTemplate('ALEXANDER', '1.1', '2027-04-26')"), week('47:45', 5, true));
  assert.deepEqual(app.read(`getRosterWeekTemplate('FRESHWATER - COLLAROY', '1.1', '${before}')`), week('36:00', 3, false));
  assert.deepEqual(app.read(`getRosterWeekTemplate('FRESHWATER - COLLAROY', '1.1', '${after}')`), week('48:00', 4, true));
  assert.deepEqual(app.read(`getRosterWeekTemplate('JOHN NUTT', 'JN1.1', '${before}')`), null);
  assert.deepEqual(app.read(`getRosterWeekTemplate('JOHN NUTT', 'JN1.1', '${after}')`), week('47:00', 5, false));
  assert.deepEqual(app.read("getRosterWeekTemplate('JOHN NUTT', 'JN1.1', '2027-02-08')"), week('46:15', 4, true));
  assert.deepEqual(app.read("getRosterWeekTemplate('JOHN NUTT', 'JN1.1', '2027-04-12')"), week('45:00', 4, true));
  assert.equal(app.read("getRosterTemplateForFamily('PARRAMATTA CLASS - WAD', '2027-02-01').cycleLengthWeeks"), 12);
  assert(app.read("getRosterWeekTemplate('ISOBEL BENNETT', 'IB1.1', '2027-02-08')"));
  assert.deepEqual(app.read("getRosterWeekTemplate('CHERYL SALISBURY', 'DH07', '2027-04-19')"), week('38:40', 4, false));
  assert.deepEqual(app.read("getRosterWeekTemplate('MANLY TEAM LEADER', 'MTL02', '2027-03-01')"), week('43:15', 4, true));
});

test('options preserve stable role IDs and expose corrected codes only for the applicable year', () => {
  const app = openApp();
  const oldOptions = app.read(`getRosterLineOptions('${before}')`);
  const newOptions = app.read(`getRosterLineOptions('${after}')`);
  assert(!oldOptions.some(option => option.family === 'BARANGAROO NIGHT GANG - GPH'));
  assert(newOptions.some(option => option.family === 'BARANGAROO NIGHT GANG - GPH' && option.line === 'GWS50'));
  assert(oldOptions.some(option => option.family === 'PPT 4 GATE & CRIBS - GPH' && option.line === 'GWS48'));
  assert(!newOptions.some(option => option.family === 'PPT 4 GATE & CRIBS - GPH' && option.line === 'GWS48'));
  assert(newOptions.some(option => option.family === 'PPT 4 GATE & CRIBS - GPH' && option.line === 'GWS58'));
  assert(newOptions.some(option => option.line === 'GWS43' && option.label.includes('Wharf 2')));
  const freshwater = newOptions.filter(option => option.family.startsWith('FRESHWATER - COLLAROY'));
  assert.equal(freshwater.filter(option => option.label.includes('M/E')).length, 4);
  assert.equal(freshwater.filter(option => option.label.includes('GPH')).length, 8);
  assert.equal(new Set(freshwater.map(option => option.value)).size, freshwater.length);
  assert.notDeepEqual(
    app.read("getRosterWeekTemplate('FRESHWATER - COLLAROY', '1.4', '2027-02-01')"),
    app.read("getRosterWeekTemplate('FRESHWATER - COLLAROY - FW1.4', 'A', '2027-02-01')"));
});

test('loading and restoring a legacy backup preserves entries but cannot shadow official current schedules', () => {
  const savedA = { startDate: before, rosterFamily: 'ALEXANDER', rosterLine: '1.1', ...week('51:23', 3, true) };
  const savedB = { startDate: after, rosterFamily: 'ALEXANDER', rosterLine: '1.1', ...week('52:34', 2, false) };
  const template = { anchorDate: '2026-01-05', cycleLengthWeeks: 1, lines: { '1.1': [week('1:02', 1, false)] } };
  const legacy = {
    rosterTemplates: { Alexander: template, Memel: template },
    timeline: { windowStartDate: before, weeksByStart: { [before]: savedA, [after]: savedB } }
  };
  const app = openApp(legacy);
  const values = date => app.read(`(({ hoursWorked, daysWorked, weekendWorked }) =>
    ({ hoursWorked, daysWorked, weekendWorked }))(getWeeksMap().get('${date}'))`);
  assert.deepEqual(values(before), week('51:23', 3, true));
  assert.deepEqual(values(after), week('52:34', 2, false));

  app.select('ALEXANDER', '1.1', before);
  app.select('ALEXANDER', '1.1', after);
  assert.deepEqual(values(before), week('1:02', 1, false));
  assert.deepEqual(values(after), week('47:45', 5, true));
  assert.deepEqual(app.read(`getRosterWeekTemplate('MEMEL', '1.1', '${after}')`), week('1:02', 1, false));
  const persisted = JSON.parse(app.saved());
  assert(!Object.hasOwn(persisted.rosterTemplates, 'JOHN NUTT'));
  app.restore(JSON.stringify({ schemaVersion: 1, state: legacy }));
  assert.deepEqual(values(after), week('52:34', 2, false));
  assert.deepEqual(app.read(`getRosterWeekTemplate('ALEXANDER', '1.1', '${after}')`), week('47:45', 5, true));
  app.restore(JSON.stringify({ schemaVersion: 1, state: persisted }));
  assert.deepEqual(values(after), week('47:45', 5, true));
  app.run(`handleWeekChange({target:{dataset:{startDate:'${after}',field:'rosterLine'},value:'Custom watch'}})`);
  assert.equal(app.read(`getWeeksMap().get('${after}').rosterLine`), 'Custom watch');
  app.run("deleteManualRosterLine('Custom watch')");
  assert.equal(app.read(`getWeeksMap().get('${after}').rosterLine`), '');
});

test('deleting an older manual entry never clears a new official line with the same code', () => {
  const app = openApp({
    timeline: {
      weeksByStart: {
        [before]: { startDate: before, rosterFamily: 'ALEXANDER', rosterLine: 'JN1.1' },
        [after]: { startDate: after, rosterFamily: 'JOHN NUTT', rosterLine: 'JN1.1' }
      }
    }
  });
  assert.equal(app.read(`isManualRosterLine(getWeeksMap().get('${before}'))`), true);
  assert.equal(app.read(`isManualRosterLine(getWeeksMap().get('${after}'))`), false);
  app.run("deleteManualRosterLine('JN1.1')");
  assert.equal(app.read(`getWeeksMap().get('${before}').rosterLine`), '');
  assert.equal(app.read(`getWeeksMap().get('${after}').rosterLine`), 'JN1.1');
});

test('Clear resets only the chosen saved week to new-week defaults and survives backup restore', () => {
  const app = openApp({
    timeline: {
      weeksByStart: {
        [before]: { startDate: before, rosterFamily: 'JOHN NUTT', rosterLine: 'Custom watch', ...week('40:00', 4, true) },
        [after]: { startDate: after, rosterFamily: 'ALEXANDER', rosterLine: '1.1', ...week('47:45', 5, true) }
      }
    }
  });
  const clear = date => app.run(`handleWeekChange({target:{dataset:{startDate:'${date}',field:'rosterLine'},value:CLEAR_WEEK_VALUE}})`);
  const blank = date => ({ ...app.read(`createWeek('${date}')`), collapsed: app.read(`getWeeksMap().get('${date}').collapsed`) });

  app.run(`{ const map = getWeeksMap(); map.set('${after}', { ...map.get('${after}'), collapsed: false }); setWeeksMap(map); }`);
  clear(after);
  assert.deepEqual(app.read(`getWeeksMap().get('${after}')`), blank(after));
  assert.equal(app.read(`getWeeksMap().get('${after}').collapsed`), false);
  assert.equal(app.read(`getWeeksMap().get('${before}').rosterLine`), 'Custom watch');
  assert.equal(app.read(`getWeeksMap().get('${before}').hoursWorked`), '40:00');
  assert.deepEqual(JSON.parse(app.saved()).timeline.weeksByStart[after], blank(after));

  const backup = app.saved();
  app.restore(JSON.stringify({ schemaVersion: 1, state: JSON.parse(backup) }));
  assert.deepEqual(app.read(`getWeeksMap().get('${after}')`), blank(after));

  clear(before);
  assert.deepEqual(app.read(`getWeeksMap().get('${before}')`), blank(before));
  app.run(`handleWeekBlur({target:{dataset:{startDate:'${before}',field:'manualRosterText'},value:'New watch'}})`);
  assert.equal(app.read(`getWeeksMap().get('${before}').rosterLine`), 'New watch');
});
