/**
 * Сохраняет Blob на устройство пользователя.
 *
 * Раньше ссылка создавалась и кликалась асинхронно после повторной загрузки
 * файла. В браузерах со строгими правилами (Safari, мобильный Chrome) такое
 * скачивание блокировалось, а файлы без встроенного просмотра (ZIP/RAR)
 * скачать было нельзя. Здесь ссылка создаётся синхронно из уже полученного
 * Blob — защита от потери пользовательского жеста не срабатывает.
 */
export function downloadBlob(blob: Blob, name: string): void {
  const filename = name.trim() || 'file'
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    // Даём браузеру время начать скачивание, затем освобождаем память.
    window.setTimeout(() => URL.revokeObjectURL(url), 10000)
  }
}
