import { describe, expect, it } from 'vitest'
import { extractMenuPath } from './MenuPathExtractor'

describe('extractMenuPath', () => {
  it('reads data-oa-menu-path', () => {
    document.body.innerHTML = `<div data-oa-menu-path="合同管理/合同列表"></div>`
    expect(extractMenuPath(document)).toEqual(['合同管理', '合同列表'])
  })

  it('reads data-oa-menu-path with > separator', () => {
    document.body.innerHTML = `<div data-oa-menu-path="合同管理 > 合同列表"></div>`
    expect(extractMenuPath(document)).toEqual(['合同管理', '合同列表'])
  })

  it('reads breadcrumb links', () => {
    document.body.innerHTML = `
      <div class="breadcrumb">
        <a>首页</a><a>行政管理</a><span>报销管理</span>
      </div>`
    expect(extractMenuPath(document)).toEqual(['行政管理', '报销管理'])
  })

  it('reads layui-breadcrumb and nav crumbs', () => {
    document.body.innerHTML = `
      <span class="layui-breadcrumb">
        <a>Home</a><a>系统</a><a>用户</a>
      </span>`
    expect(extractMenuPath(document)).toEqual(['系统', '用户'])
  })

  it('skips layui breadcrumb separator spans', () => {
    document.body.innerHTML =
      '<div class="layui-breadcrumb"><a>行政管理</a><span>/</span><a>报销管理</a></div>'
    expect(extractMenuPath(document)).toEqual(['行政管理', '报销管理'])
  })

  it('dedupes crumbs and keeps order', () => {
    document.body.innerHTML = `
      <nav aria-label="面包屑">
        <a>行政管理</a><a>行政管理</a><a>报销管理</a>
      </nav>`
    expect(extractMenuPath(document)).toEqual(['行政管理', '报销管理'])
  })

  it('returns empty when missing', () => {
    document.body.innerHTML = `<div>no crumb</div>`
    expect(extractMenuPath(document)).toEqual([])
  })
})
