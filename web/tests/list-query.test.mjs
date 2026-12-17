import assert from 'node:assert/strict'
import { test } from 'vitest'
import { queryList } from '../src/components/patterns/list-query.ts'
const sample = [
  { id: 'B', name: '项目乙', status: '正常', updated: Date.UTC(2027, 0, 1) },
  { id: 'C', name: '项目丙', status: '暂停', updated: Date.UTC(2026, 11, 31) },
  { id: 'A', name: '项目甲', status: '正常', updated: Date.UTC(2027, 0, 1) },
]
const query = (options) =>
  queryList(sample, { search: () => '组长' }, [{ key: 'updated', sortable: true }], {
    keyword: '',
    filter: '',
    key: 'updated',
    asc: false,
    size: 20,
    page: 1,
    ...options,
  })
test('跨年排序，同时间按编号稳定排序', () => {
  assert.deepEqual(
    query().displayed.map((r) => r.id),
    ['A', 'B', 'C'],
  )
  assert.deepEqual(
    query({ asc: true }).displayed.map((r) => r.id),
    ['C', 'A', 'B'],
  )
})

test('关键词交集、过滤和末页修正', () => {
  assert.deepEqual(
    query({ keyword: '组长   甲', filter: '正常' }).displayed.map((r) => r.id),
    ['A'],
  )
  assert.equal(query({ page: 22 }).page, 1)
})

// A numeric field sorts by its own value even when updated is in the opposite order.
const prices = [2, 10, 2].map((price, i) => ({ ...sample[i], price }))
const byPrice = (columns, key = 'price', asc = true) =>
  queryList(
    prices,
    {
      search: () => '',
      defaultSort: { key: 'price', asc: true },
    },
    columns,
    { keyword: '', filter: '', key, asc, size: 20, page: 1 },
  )
const priceColumns = [
  { key: 'price', sortable: true },
  { key: 'name', sortable: true },
]
test('数值排序、失效列和自定义比较函数', () => {
  assert.deepEqual(
    byPrice(priceColumns).displayed.map((r) => r.id),
    ['A', 'B', 'C'],
  )
  assert.deepEqual(
    byPrice(priceColumns, 'price', false).displayed.map((r) => r.id),
    ['C', 'A', 'B'],
  )
  assert.deepEqual(
    byPrice(priceColumns, 'removed').displayed.map((r) => r.price),
    [2, 2, 10],
  )
  assert.deepEqual(
    byPrice([{ key: 'price', sortable: true, compare: (a, b) => b.price - a.price }]).displayed.map((r) => r.price),
    [10, 2, 2],
  )
})

test('无排序保留原顺序，派生列必须提供比较函数', () => {
  assert.deepEqual(
    byPrice([]).hits.map((r) => r.id),
    ['B', 'C', 'A'],
  )
  assert.throws(() => byPrice([{ key: 'calculated', sortable: true }]), /compare/)
})

test('每页条数回退、空结果和无效页码', () => {
  assert.equal(query({ size: 0, preferredSize: 50 }).size, 50)
  assert.equal(query({ size: 20, preferredSize: 50 }).size, 20)
  assert.equal(query({ page: NaN }).page, 1)
  const empty = query({ page: 99, keyword: '不存在' })
  assert.equal(empty.page, 1)
  assert.deepEqual(empty.displayed, [])
})
