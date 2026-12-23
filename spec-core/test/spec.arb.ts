/** 属性测试共用：随机需求包（形状大体正确，内容随机）。 */
import fc from 'fast-check';

const sid = fc.constantFrom('A', 'B', 'Page2', 'C');
const word = fc.constantFrom('', 'x', '确定', '见上', '默认：x', '待确认', 'page=W1', 'page 为空', 'a=1', 'all');
const opt = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const list = <T>(a: fc.Arbitrary<T>, maxLength = 3) => fc.array(a, { maxLength });
const message = fc.record({ when: opt(word), component: fc.constantFrom('toast', 'hud'), text: word });
const api = fc.record({ endpoint: opt(fc.constantFrom('x.do', 'y.do')), ref: opt(fc.constantFrom(1, '2')), pending: opt(word), when: opt(word), branches: list(fc.constantFrom<unknown>('page', { field: 'page', values: ['W1'] })), ignore: list(fc.record({ value: word, reason: opt(word) })) }, { requiredKeys: [] });
const screen = fc.record({
  id: sid, title: opt(word), kind: opt(fc.constantFrom('form', 'swiftui', 'x')), draft: opt(fc.constantFrom('none', 'drafts/a.png')), design: opt(fc.constantFrom('direct', 'y')), note: opt(word),
  apis: opt(fc.oneof(fc.constant('none'), list(api))), on: opt(fc.record({ back: opt(word), confirm: opt(word) })), states: opt(fc.record({ loading: opt(word), error: opt(word) })),
  messages: list(message), open: list(fc.record({ q: word, blocks: opt(fc.oneof(fc.constant('all'), list(sid))) })), inputs: list(fc.record({ field: word, rules: list(fc.constantFrom('integer', 'judge_on_blur')) })),
}, { requiredKeys: ['id'] });
export const spec = fc.record({
  version: fc.constantFrom(1, 2),
  module: fc.record({ name: word, repo: fc.constant('.'), dir: word, prefix: word, notes: list(fc.record({ id: fc.constantFrom('1', '2'), text: word })) }),
  screens: fc.array(screen, { minLength: 1, maxLength: 3 }),
  links: list(fc.record({ from: sid, to: opt(sid), trigger: word, when: opt(word), action: fc.constantFrom('push', 'popTo', 'stay', 'jump'), message: opt(message) }), 5),
  flows: list(fc.record({ id: fc.constantFrom('f', 'g'), screens: list(sid), state: list(fc.record({ key: word, show_on: opt(sid) })) }), 2),
});
