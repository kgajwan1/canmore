import type { IPCChannels } from './ipc.js';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type Dataset = IPCChannels['fingage:businessExport']['req']['dataset'];
type Format = IPCChannels['fingage:businessExport']['req']['format'];

type ExportRow = Record<string, unknown> & { recordType: string };

function getExportRows(snapshot: BusinessSnapshot, dataset: Dataset): ExportRow[] {
  const rows: ExportRow[] = [];
  const add = (recordType: string, value: unknown) => {
    if (Array.isArray(value)) {
      for (const record of value) {
        if (record && typeof record === 'object' && !Array.isArray(record)) {
          rows.push({ recordType, ...(record as Record<string, unknown>) });
        }
      }
    } else if (value && typeof value === 'object') {
      rows.push({ recordType, ...(value as Record<string, unknown>) });
    }
  };

  if (dataset === 'all') add('profile', snapshot.profile);
  if (dataset === 'all' || dataset === 'summary') add('summary', snapshot.stats);
  if (dataset === 'all' || dataset === 'inventory') {
    add('inventoryItem', snapshot.inventoryItems);
    add('lowStockAction', snapshot.lowStockActions);
    add('inventoryMovement', snapshot.inventoryMovements ?? []);
    add('restockOrder', snapshot.restockOrders ?? []);
  }
  if (dataset === 'all' || dataset === 'invoices') add('invoice', snapshot.invoices);
  if (dataset === 'all' || dataset === 'bills') add('bill', snapshot.bills);
  if (dataset === 'all' || dataset === 'payroll') add('employeePayroll', snapshot.employees);
  if (dataset === 'all' || dataset === 'taxes') add('taxDeadline', snapshot.deadlines);
  return rows;
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  if (typeof value === 'string' && /^(?:\s|\uFEFF)*[=+\-@]/.test(value)) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}

export function serializeFinGageExport(
  snapshot: BusinessSnapshot,
  dataset: Dataset,
  format: Format,
): string {
  const rows = getExportRows(snapshot, dataset);
  if (format === 'json') {
    return JSON.stringify({ exportedAt: new Date().toISOString(), dataset, records: rows }, null, 2);
  }

  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  if (columns.length === 0) return 'recordType\n';
  return [
    columns.map(csvCell).join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(',')),
  ].join('\n');
}
