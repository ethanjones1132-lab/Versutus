import { demoOn, exitDemo, startDemo, subscribeDemo } from '@/lib/demo/demo-mode';

test('the demo starts and ends on a tap, and tells its listeners once each time', () => {
  const heard = jest.fn();
  const stop = subscribeDemo(heard);
  expect(demoOn()).toBe(false);
  startDemo();
  startDemo();
  expect(demoOn()).toBe(true);
  exitDemo();
  exitDemo();
  expect(demoOn()).toBe(false);
  expect(heard).toHaveBeenCalledTimes(2);
  stop();
});
