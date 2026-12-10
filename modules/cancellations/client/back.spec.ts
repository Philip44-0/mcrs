import cancellations from './index';

describe('the back button on the cancellations page (#222)', () => {
  it('returns to the page it was opened from, for example a closing of the till', () => {
    const route = cancellations.routes!.find((r) => r.path === 'cancellations')!;
    expect(route.data).toEqual({ parent: '/admin', back: 'history' });
  });
});
