import reports from './index';

describe('the back button on the reports page (#222)', () => {
  it('returns to the page it was opened from, for example a closing of the till', () => {
    const route = reports.routes!.find((r) => r.path === 'reports')!;
    expect(route.data).toEqual({ parent: '/admin', back: 'history' });
  });
});
