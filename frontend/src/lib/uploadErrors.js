import { tr } from './preferences'

/**
 * Translate structured FileParseError codes into calm, human-readable,
 * actionable Thai & English copy. Never exposes raw library/parser exceptions.
 */
export function formatUploadError(code, meta = {}) {
  switch (code) {
    case 'UNSUPPORTED_TYPE': {
      const title = tr('ไม่รองรับไฟล์ประเภทนี้', 'Unsupported file type')
      if (meta?.isPdf) {
        return {
          title,
          detail: tr(
            'ไม่รองรับไฟล์ PDF กรุณาเลือกไฟล์ Excel, CSV หรือ ZIP',
            'PDF files are not supported. Please choose an Excel, CSV, or ZIP file.',
          ),
        }
      }
      if (meta?.isImage) {
        return {
          title,
          detail: tr(
            'ไม่รองรับไฟล์รูปภาพ กรุณาเลือกไฟล์ Excel, CSV หรือ ZIP',
            'Image files are not supported. Please choose an Excel, CSV, or ZIP file.',
          ),
        }
      }
      return {
        title,
        detail: tr(
          'กรุณาเลือกไฟล์ Excel (.xlsx, .xls), CSV หรือ ZIP',
          'Please choose an Excel (.xlsx, .xls), CSV, or ZIP file.',
        ),
      }
    }

    case 'EMPTY_FILE':
      return {
        title: tr('ไฟล์นี้ไม่มีข้อมูล', 'This file is empty'),
        detail: tr(
          'ไฟล์นี้ไม่มีข้อมูล กรุณาเลือกไฟล์ที่มีข้อมูล',
          'This file contains no data. Please choose a file with data.',
        ),
      }

    case 'ZIP_NO_CSV':
      return {
        title: tr('ไม่พบไฟล์ CSV ในไฟล์ ZIP', 'No CSV files in archive'),
        detail: tr(
          'ไฟล์ ZIP นี้ไม่มีไฟล์ CSV อยู่ภายใน กรุณาตรวจสอบไฟล์แล้วลองอีกครั้ง',
          'This ZIP archive contains no CSV files. Please check the archive and try again.',
        ),
      }

    case 'MISSING_COLUMNS': {
      const cols = Array.isArray(meta?.missingColumns) && meta.missingColumns.length > 0
        ? ` (${meta.missingColumns.slice(0, 4).join(', ')})`
        : ''
      return {
        title: tr('ไฟล์นี้มีข้อมูลไม่ครบ', 'Missing required columns'),
        detail: tr(
          `ไฟล์นี้มีข้อมูลไม่ครบ กรุณาเพิ่มคอลัมน์ที่ขาด${cols}`,
          `This file is missing required columns. Please add the missing columns${cols}.`,
        ),
      }
    }

    case 'UNRECOGNIZED_TABLE':
      return {
        title: tr('ไม่สามารถระบุประเภทตารางได้', 'Unrecognized table'),
        detail: tr(
          'ไม่สามารถระบุประเภทตารางได้ กรุณาเลือกประเภทข้อมูล',
          'Unable to identify the table type. Please select the matching data table.',
        ),
      }

    case 'DUPLICATE_DATA':
      return {
        title: tr('พบข้อมูลซ้ำ', 'Duplicate data found'),
        detail: tr(
          'พบข้อมูลซ้ำ กรุณาตรวจสอบก่อนนำเข้า',
          'Duplicate data was detected. Please review before importing.',
        ),
      }

    case 'CORRUPTED_FILE':
    case 'READ_ERROR':
    default:
      return {
        title: tr('ไม่สามารถอ่านไฟล์นี้ได้', 'Unable to read file'),
        detail: tr(
          'ไม่สามารถอ่านไฟล์นี้ได้ กรุณาตรวจสอบไฟล์แล้วลองอีกครั้ง',
          'Unable to read this file. Please verify the file and try again.',
        ),
      }
  }
}

export function formatBackupError(err) {
  const raw = String(err?.message || '')
  if (/20\s*MB|size|large/i.test(raw)) {
    return tr(
      'ไฟล์สำรองมีขนาดใหญ่เกิน 20 MB กรุณาเลือกไฟล์ขนาดไม่เกิน 20 MB',
      'Backup file exceeds the 20 MB limit. Please select a smaller file.',
    )
  }
  if (/JSON|parse|syntax|unexpected/i.test(raw)) {
    return tr(
      'ไฟล์นี้ไม่ใช่ไฟล์สำรอง JSON ที่ถูกต้อง กรุณาเลือกไฟล์ที่ส่งออกจากระบบนี้',
      'This file is not a valid JSON backup. Please select a backup exported from this app.',
    )
  }
  return tr(
    'ไม่สามารถกู้คืนไฟล์สำรองนี้ได้ กรุณาตรวจสอบไฟล์แล้วลองอีกครั้ง',
    'Unable to restore this backup file. Please check the file and try again.',
  )
}
