import { describe, expect, it } from 'vitest';
import {
  appliedRequirements,
  canPick,
  compareBarText,
  compareHref,
  emptySelection,
  fieldPrompt,
  MAX_COMPARE,
  toggleCompare,
  type SpecField,
} from './offer-compare';

const laptop = (id: string) => ({ id, categoryId: 'laptops' });
const monitor = (id: string) => ({ id, categoryId: 'monitors' });

describe('choosing offers to compare', () => {
  it('fixes the category on the first pick and refuses another category', () => {
    let sel = toggleCompare(emptySelection(), laptop('a'));
    expect(sel).toEqual({ categoryId: 'laptops', ids: ['a'] });
    expect(toggleCompare(sel, monitor('m'))).toBe(sel);
    expect(canPick(sel, monitor('m'))).toBe(false);
    sel = toggleCompare(sel, laptop('b'));
    expect(sel.ids).toEqual(['a', 'b']);
  });

  it('frees the category once nothing is picked', () => {
    const sel = toggleCompare(toggleCompare(emptySelection(), laptop('a')), laptop('a'));
    expect(sel).toEqual({ categoryId: null, ids: [] });
    expect(canPick(sel, monitor('m'))).toBe(true);
  });

  it('stops at ten, as the server does', () => {
    let sel = emptySelection();
    for (let i = 0; i < MAX_COMPARE + 2; i++) sel = toggleCompare(sel, laptop(String(i)));
    expect(sel.ids).toHaveLength(MAX_COMPARE);
    expect(canPick(sel, laptop('99'))).toBe(false);
    expect(canPick(sel, laptop('0'))).toBe(true);
  });

  it('opens the comparison only with two or more', () => {
    const one = toggleCompare(emptySelection(), laptop('a'));
    expect(compareHref(one)).toBeNull();
    expect(compareBarText(one)).toMatch(/at least one more/);
    const two = toggleCompare(one, laptop('b'));
    expect(compareHref(two)).toBe('/offer-compare?categoryId=laptops&ids=a,b');
    expect(compareBarText(two)).toBe('2 selected to compare');
  });
});

describe('what is required', () => {
  const fields: SpecField[] = [
    { key: 'ram', label: 'RAM', dataType: 'NUMBER', unit: 'GB', intent: 'AT_LEAST' },
    { key: 'os', label: 'Operating system', dataType: 'TEXT', unit: null, intent: null },
  ];

  it('reads a field as a question', () => {
    expect(fieldPrompt(fields[0]!)).toBe('RAM (GB), at least');
    expect(fieldPrompt(fields[1]!)).toBe('Operating system');
  });

  it('sends only known fields with a value, each once', () => {
    expect(
      appliedRequirements(
        [
          { key: 'ram', value: ' 16 ', mandatory: true },
          { key: 'ram', value: '32', mandatory: false },
          { key: 'os', value: '', mandatory: false },
          { key: 'ghost', value: 'x', mandatory: false },
        ],
        fields,
      ),
    ).toEqual([{ key: 'ram', value: '16', mandatory: true }]);
  });
});
