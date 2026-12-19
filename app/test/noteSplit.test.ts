import { describe, expect, it } from 'vitest';
import { joinLines, splitNoteText } from '../src/renderer/src/lib/noteSplit';

const L = (text: string, top: number, x = 0.1, h = 0.03) => ({ text, x, top, h });
const opts = (taken: string[] = []) => ({ taken, fallbackPrefix: 'N' });

describe('说明图文字切成条目', () => {
  it('29.6 那张：一条，含 1） 2） 两段和 —— 子项', () => {
    const lines = [
      L('29.6 在B12点击过"归档"的数据', 0.05),
      L('1） 归档数需纳入', 0.15),
      L('——C34的"已归档"，且需以红色字展示，如图所示', 0.25),
      L('——D56的"已归档"，且需以红色字展示，如图所示', 0.35),
      L('2） 归档数与条数需在A12相应列表以括号内红色字的型式展示，如图所示', 0.45),
    ];
    const r = splitNoteText(lines, opts());
    expect(r.map((x) => x.id)).toEqual(['29.6']);
    expect(r[0].text.split('\n')).toHaveLength(5);
    expect(r[0].text).toContain('1） 归档数需纳入');
    expect(r[0].text).toContain('2） 归档数与条数');
  });

  it('两条编号 30.1 / 30.2 切成两条，续行并进当前条目', () => {
    const r = splitNoteText([
      L('30.1 本次归档范围', 0.05), L('按创建时间近到远累加', 0.12),
      L('30.2 依创建时间排序', 0.3), L('近的在上', 0.37),
    ], opts());
    expect(r).toEqual([
      { id: '30.1', text: '30.1 本次归档范围\n按创建时间近到远累加' },
      { id: '30.2', text: '30.2 依创建时间排序\n近的在上' },
    ]);
  });

  it('多位编号 30.12 能认；乱序输入按 top 排', () => {
    const r = splitNoteText([L('正文', 0.2), L('30.12 标题', 0.1)], opts());
    expect(r).toEqual([{ id: '30.12', text: '30.12 标题\n正文' }]);
  });

  it('没有多级编号时退而用单级（1、 2.）', () => {
    const r = splitNoteText([L('1、第一条', 0.1), L('续行', 0.2), L('2. 第二条', 0.3)], opts());
    expect(r.map((x) => x.id)).toEqual(['1', '2']);
    expect(r[0].text).toBe('1、第一条\n续行');
  });

  it('有多级编号时，1） 和 1、 都不开新条目', () => {
    const r = splitNoteText([L('29.6 标题', 0.1), L('1、子项', 0.2), L('2）子项', 0.3)], opts());
    expect(r).toHaveLength(1);
  });

  it('第一个编号之前的文字成 N1 条目', () => {
    const r = splitNoteText([L('前言一行', 0.05), L('30.1 条目', 0.2)], opts());
    expect(r.map((x) => x.id)).toEqual(['N1', '30.1']);
    expect(r[0].text).toBe('前言一行');
  });

  it('整张图都没编号：整张一个条目 N<k>，跳过已占用的', () => {
    const r = splitNoteText([L('没有编号的说明', 0.1), L('第二行', 0.2)], opts(['N1', 'N2']));
    expect(r).toEqual([{ id: 'N3', text: '没有编号的说明\n第二行' }]);
  });

  it('id 与已有重复加 -2、-3；本批内重复也算', () => {
    expect(splitNoteText([L('29.6 a', 0.1)], opts(['29.6']))[0].id).toBe('29.6-2');
    expect(splitNoteText([L('29.6 a', 0.1)], opts(['29.6', '29.6-2']))[0].id).toBe('29.6-3');
    expect(splitNoteText([L('30.1 a', 0.1), L('30.1 b', 0.2)], opts()).map((x) => x.id)).toEqual(['30.1', '30.1-2']);
  });

  it('同一行里的多段按 x 用空格连；空文字行丢掉', () => {
    expect(joinLines([L('右', 0.1, 0.6), L('左', 0.102, 0.1), L('  ', 0.3), L('下一行', 0.2)])).toEqual(['左 右', '下一行']);
    expect(splitNoteText([], opts())).toEqual([]);
  });

  it('有多级编号时，单级章节行也开新条目（30.4 之后的 31、32）', () => {
    const r = splitNoteText([
      L('30.4在A12或C34点击过“归档”的数据', 0.05), L('1） 归档数需纳入', 0.1), L('2） 达到条件后，F90相应列表红字需变为“已归档完”', 0.15),
      L('31 C34', 0.2), L('点击“归档”后所见为D56，本次进入二阶段', 0.25),
      L('32 D56', 0.3), L('页面上，除便签列表上方文字以外，其他均同便签页“归1”A12', 0.35),
    ], opts());
    expect(r.map((x) => x.id)).toEqual(['30.4', '31', '32']);
    expect(r[0].text).toContain('2） 达到条件后');
    expect(r[1].text).toBe('31 C34\n点击“归档”后所见为D56，本次进入二阶段');
  });

  it('单级章节行是本图多级编号的首段（29 A12 后接 29.1），开头的也成条目', () => {
    const r = splitNoteText([L('30 F90', 0.05), L('30.1 该便签本次归档范围', 0.1), L('29 A12', 0.3), L('29.1 说明', 0.4)], opts());
    expect(r.map((x) => x.id)).toEqual(['30', '30.1', '29', '29.1']);
  });

  it('1） 2） 和不相干的单级数字行仍是续行；单级数字与上一条不连续也不拆', () => {
    const r = splitNoteText([L('30.1 标题', 0.1), L('1）子项', 0.2), L('7 个便签', 0.3)], opts());
    expect(r).toHaveLength(1);
  });
});
