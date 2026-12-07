import { normalizeDob, parseMoney } from './normalizers';

describe('normalizeDob', () => {
    it.each([
        ['1980-05-15', '1980-05-15'],
        ['12/31/1992', '1992-12-31'],
        ['07/04/1988', '1988-07-04'], // slash = MM/DD
        ['25-04-1975', '1975-04-25'], // dash  = DD-MM
        ['15-08-1999', '1999-08-15'],
        ['04/25/1975', '1975-04-25'],
        ['25/04/1975', '1975-04-25'], // unambiguous day>12 -> swap
        ['31-02-2000', null],         // impossible date
        ['', null],
    ])('%s -> %s', (input, out) => expect(normalizeDob(input)).toBe(out));
});

describe('parseMoney', () => {
    it.each([
        ['$150.50', 150.5], ['2,450.75', 2450.75], ['1,250.00', 1250],
        ['€300.00', 300], ['$-15.00', -15], ['(10.00)', -10], ['', null],
    ])('%s -> %s', (input, out) => expect(parseMoney(input)).toBe(out));
});