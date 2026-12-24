import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  filterAndRankSelectOptions,
  getMatchHighlightParts,
  normalizeSelectText,
  scoreSelectOption,
  tokenizeSelectQuery,
  type SmartSelectOption,
} from './smartSelectFilter.ts';

const SAMPLE_OPTIONS: SmartSelectOption[] = [
  {
    value: '',
    label: 'All Projects',
  },
  {
    value: 'PR-3523',
    label: 'PR-3523 — Giving Back Kolkata',
    sublabel: 'West Bengal',
    group: 'Active Projects',
    keywords: 'east region youth sports',
  },
  {
    value: 'PR-1042',
    label: 'PR-1042 — Mumbai Livelihood Hub',
    sublabel: 'Maharashtra',
    group: 'Active Projects',
    keywords: 'west skill center',
  },
  {
    value: 'PR-2099',
    label: 'PR-2099 — Kolkata Sports Cones Drive',
    sublabel: 'West Bengal',
    group: 'Special Drives',
    keywords: 'equipment cones',
  },
  {
    value: 'ITC-002',
    label: 'Training Cones (Set of 10)',
    sublabel: 'Sports Equipment · Code ITC-002',
    group: 'Sports',
    keywords: 'marker cone drill',
  },
  {
    value: 'ITC-005',
    label: 'Football Size 5',
    sublabel: 'Sports Equipment · Code ITC-005',
    group: 'Sports',
    keywords: 'ball soccer',
  },
];

describe('smartSelectFilter', () => {
  it('normalizes punctuation, case, and repeated whitespace', () => {
    assert.equal(normalizeSelectText('  PR-3523 — Kolkata (East/Hub)_v2!  '), 'pr 3523 kolkata east hub v2!');
    assert.equal(normalizeSelectText(''), '');
    assert.equal(normalizeSelectText('A / B , C; D: [E]'), 'a b c d e');
  });

  it('tokenizes multi-word queries and ignores empty tokens', () => {
    assert.deepEqual(tokenizeSelectQuery('  kolkata   PR-3523 / cones '), ['kolkata', 'pr', '3523', 'cones']);
    assert.deepEqual(tokenizeSelectQuery('   --- ///  '), []);
    assert.deepEqual(tokenizeSelectQuery(''), []);
  });

  it('preserves original option order for empty or punctuation-only queries', () => {
    assert.deepEqual(filterAndRankSelectOptions(SAMPLE_OPTIONS, ''), SAMPLE_OPTIONS);
    assert.deepEqual(filterAndRankSelectOptions(SAMPLE_OPTIONS, '   ---  '), SAMPLE_OPTIONS);
  });

  it('supports multi-token AND matching in any order across label, value, sublabel, group, and keywords', () => {
    const byOrderReversed = filterAndRankSelectOptions(SAMPLE_OPTIONS, 'kolkata giving');
    assert.deepEqual(byOrderReversed.map((o) => o.value), ['PR-3523']);

    const acrossGroupAndSublabel = filterAndRankSelectOptions(SAMPLE_OPTIONS, 'special bengal');
    assert.deepEqual(acrossGroupAndSublabel.map((o) => o.value), ['PR-2099']);

    const acrossKeyword = filterAndRankSelectOptions(SAMPLE_OPTIONS, 'soccer size');
    assert.deepEqual(acrossKeyword.map((o) => o.value), ['ITC-005']);

    const noMatch = filterAndRankSelectOptions(SAMPLE_OPTIONS, 'kolkata soccer');
    assert.deepEqual(noMatch, []);
  });

  it('matches separator-free codes like pr3523 and itc002', () => {
    const projMatches = filterAndRankSelectOptions(SAMPLE_OPTIONS, 'pr3523');
    assert.deepEqual(projMatches.map((o) => o.value), ['PR-3523']);

    const itemMatches = filterAndRankSelectOptions(SAMPLE_OPTIONS, 'itc002');
    assert.deepEqual(itemMatches.map((o) => o.value), ['ITC-002']);
  });

  it('ranks exact matches above prefix, word-boundary, and sublabel/keyword matches', () => {
    const rankedOptions: SmartSelectOption[] = [
      { value: 'SUB', label: 'Warehouse North', sublabel: 'cones depot' },
      { value: 'MID', label: 'Red Training Cones', sublabel: 'Sports' },
      { value: 'PRE', label: 'Cones Set Large', sublabel: 'Sports' },
      { value: 'EXACT', label: 'Cones', sublabel: 'Sports' },
    ];
    const results = filterAndRankSelectOptions(rankedOptions, 'cones');
    assert.deepEqual(results.map((o) => o.value), ['EXACT', 'PRE', 'MID', 'SUB']);

    assert.ok(scoreSelectOption(rankedOptions[3], 'cones') > scoreSelectOption(rankedOptions[2], 'cones'));
    assert.ok(scoreSelectOption(rankedOptions[2], 'cones') > scoreSelectOption(rankedOptions[1], 'cones'));
    assert.ok(scoreSelectOption(rankedOptions[1], 'cones') > scoreSelectOption(rankedOptions[0], 'cones'));
    assert.equal(scoreSelectOption(rankedOptions[0], 'nonexistent'), -1);
  });

  it('returns accurate highlight segments without dropping or mutating characters', () => {
    const source = 'PR-3523 — Giving Back Kolkata';
    const parts = getMatchHighlightParts(source, 'kolkata 3523');
    assert.equal(parts.map((p) => p.text).join(''), source);
    assert.deepEqual(
      parts.filter((p) => p.match).map((p) => p.text),
      ['3523', 'Kolkata'],
    );

    // Empty query returns a single unmatched segment
    assert.deepEqual(getMatchHighlightParts(source, ''), [{ text: source, match: false }]);

    // Overlapping tokens highlight cleanly without duplication
    const overlap = getMatchHighlightParts('Stock Summary Report', 'sum summary');
    assert.equal(overlap.map((p) => p.text).join(''), 'Stock Summary Report');
    assert.deepEqual(
      overlap.filter((p) => p.match).map((p) => p.text),
      ['Summary'],
    );
  });
});
