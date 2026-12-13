// Only browser primitives are available to the standalone viewer. Portraits are
// pre-sized public assets, so neither an image proxy nor an app session is used.
export const getImageProps = (props: object) => ({ props });
export const locale = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
export const say = (en: string, zh: string) => locale === 'zh' ? zh : en;

const messages: Record<string, string> = {
  bookingConflict: say('Conflict', '时间冲突'),
  tentativeSlot: say('Tentative', '待确认'),
  statusCompleted: say('Completed', '已完成'),
  statusCancelled: say('Cancelled', '已取消'),
  statusInProgress: say('In progress', '服务中'),
  confirmedSlot: say('Confirmed', '已确认'),
  statusScheduled: say('Scheduled', '已安排'),
  untitled: say('Service visit', '上门服务'),
  noEntries: say('No matching visits', '没有匹配的预约'),
  assignedTo: say('Assigned to', '负责人'),
  resource: say('Technician', '技师'),
};

export function useI18n() {
  return { locale, t: (key: string, { count = 0 } = {}) =>
    key === 'planning.appointmentCount'
      ? say(`${count} ${count === 1 ? 'visit' : 'visits'}`, `${count} 次预约`)
      : messages[key.replace(/^planning\./, '')] };
}
