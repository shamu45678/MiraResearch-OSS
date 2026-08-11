const DEFAULT_PAGE_SIZE = 10

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : fallback
}

function buildPagination(list, page, pageSize) {
  const source = Array.isArray(list) ? list : []
  const size = Math.max(toInt(pageSize, DEFAULT_PAGE_SIZE), 1)
  const totalItems = source.length
  const totalPages = Math.max(Math.ceil(totalItems / size), 1)
  const currentPage = Math.min(Math.max(toInt(page, 1), 1), totalPages)
  const startIndex = totalItems ? (currentPage - 1) * size : 0
  const endIndex = Math.min(startIndex + size, totalItems)

  return {
    items: source.slice(startIndex, endIndex),
    info: {
      pageSize: size,
      totalItems,
      totalPages,
      currentPage,
      pageInput: String(currentPage),
      startItem: totalItems ? startIndex + 1 : 0,
      endItem: endIndex,
      hasPrev: currentPage > 1,
      hasNext: currentPage < totalPages
    }
  }
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  buildPagination
}
