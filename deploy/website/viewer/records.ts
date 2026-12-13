import type { PlanningDisplayEntry } from "@/app/w/[workspaceId]/planning/planning-presentation";

export type Visit = PlanningDisplayEntry & {
  resource_name: string;
  resource_avatar_url: string;
  customer_name: string;
  location_name: string;
  subject_name: string;
  work_order_number: string;
  equipment: string;
  notes: string;
  result: string;
  trade: string;
  customerId: string;
  address: string;
};

// Fictional Fairview accounts, including the sites in the Acme showcase.
// Only public sample fields live here. No customer export or workspace access.
const sites = [
  ["Northline Property Services", "Northline Service Depot", "Northline 服务站", "42 Harbor Lane"],
  ["Westhaven Offices", "Westhaven Business Center", "Westhaven 商务中心", "220 Market Street"],
  ["Oakridge Food Group", "Oakridge Production Kitchen", "Oakridge 中央厨房", "47 Mill Road"],
  ["Pinecrest Learning", "Pinecrest Learning Center", "Pinecrest 教学中心", "18 School Lane"],
  ["Northline Logistics", "Northline Distribution Hub", "Northline 配送中心", "330 Depot Avenue"],
  ["Willow Creek Hotel", "Willow Creek Hotel", "Willow Creek 酒店", "92 Riverside Drive"],
  ["Silverstone Retail", "Silverstone Shopping Arcade", "Silverstone 商场", "75 High Street"],
  ["Redwood Fitness", "Redwood Fitness Club", "Redwood 健身中心", "14 Park Avenue"],
  ["Eastbank Medical", "Eastbank Clinic", "Eastbank 诊所", "210 Health Way"],
  ["Rosewood Living", "Rosewood Assisted Living", "Rosewood 养老公寓", "26 Garden Road"],
  ["Meadowfield Foods", "Meadowfield Cold Store", "Meadowfield 冷库", "66 Orchard Lane"],
  ["Kingsley Studios", "Kingsley Creative Studios", "Kingsley 创意工作室", "43 Foundry Street"],
  ["Birchwood Engineering", "Birchwood Workshop", "Birchwood 车间", "105 Industrial Way"],
  ["Stonebridge Hospitality", "Stonebridge Conference Center", "Stonebridge 会议中心", "9 Bridge Street"],
  ["Hillcrest Community", "Hillcrest Community Hall", "Hillcrest 社区大厅", "38 Hill Road"],
  ["Fairway Market", "Fairway Food Market", "Fairway 生鲜超市", "53 Station Road"],
  ["Elm Court Property", "Elm Court Offices", "Elm Court 办公楼", "82 Elm Avenue"],
  ["Clearwater Sports", "Clearwater Sports Center", "Clearwater 体育中心", "12 Lake Road"],
  ["Brighton Workshops", "Brighton Maker Center", "Brighton 创客中心", "71 Workshop Lane"],
  ["Crescent Arts", "Crescent Arts Center", "Crescent 艺术中心", "29 Crescent Street"],
  ["Hawthorne Foods", "Hawthorne Food Hall", "Hawthorne 美食广场", "150 Hawthorne Road"],
  ["Seabrook Offices", "Seabrook Business Park", "Seabrook 商务园", "24 Coast Road"],
  ["Parkside Care", "Parkside Care Center", "Parkside 护理中心", "63 Parkside Avenue"],
  ["Cedar & Co.", "Cedar Showroom", "Cedar 展厅", "28 Pine Street"],
  ["Riverside Press", "Riverside Print Works", "Riverside 印刷厂", "56 Water Street"],
  ["Kestrel Coffee", "Kestrel Roastery", "Kestrel 烘焙工坊", "33 Bay Lane"],
  ["Evergreen Books", "Evergreen Bookstore", "Evergreen 书店", "82 Maple Street"],
  ["Mariner Storage", "Pier 6 Warehouse", "6 号码头仓库", "6 Pier Road"],
  ["Lakeview Dental", "Lakeview Dental Center", "Lakeview 口腔中心", "74 Lake Road"],
  ["Brookside Bakery", "Brookside Bakehouse", "Brookside 面包工坊", "27 Mill Road"],
  ["Valley Audio", "Valley Sound Studio", "Valley 录音棚", "39 Sound Lane"],
  ["Maple House", "Maple House Guest Suites", "Maple House 客房楼", "110 Meadow Way"],
  ["Juniper Properties", "Juniper Court", "Juniper 公寓", "4 Terrace Road"],
  ["Pacific Textiles", "Pacific Design Loft", "Pacific 设计中心", "36 Pearl Street"],
  ["Verde Horticulture", "Verde Garden Center", "Verde 园艺中心", "148 Grove Lane"],
  ["Union Kitchens", "Union Catering Hall", "Union 宴会厅", "183 Court Street"],
  ["Lantern Theatre", "Lantern Playhouse", "Lantern 剧院", "67 Broadway"],
  ["Bluebird Laundry", "Bluebird Service Center", "Bluebird 洗衣中心", "86 Canal Street"],
  ["Granite Builders", "Granite Field Office", "Granite 项目部", "96 Hill Road"],
  ["Sage Veterinary", "Sage Animal Hospital", "Sage 动物医院", "12 Sage Street"],
  ["Windsor Athletics", "Windsor Field House", "Windsor 运动馆", "4 Field Lane"],
  ["Horizon Foods", "Horizon Test Kitchen", "Horizon 研发厨房", "16 Sunset Avenue"],
  ["Greenleaf Management", "Greenleaf Plaza", "Greenleaf 广场", "75 Palm Lane"],
  ["Chapel Music", "Chapel Rehearsal Hall", "Chapel 排练厅", "16 Chapel Road"],
  ["Summit Packaging", "Summit Plant", "Summit 工厂", "61 Summit Drive"],
] as const;

type Translate = (en: string, zh: string) => string;

function roster(t: Translate) {
  return [
    {
      name: "David Park", slug: "david-park", trade: t("HVAC", "暖通"), minutes: [480, 690, 855],
      jobs: [
        {
          prefix: "PT", asset: t("Transfer pump 01", "输送泵 01"),
          inspect: t("Inspect transfer pump leak", "检查输送泵漏水"),
          request: t("Water collects under the pump after each cycle.", "每次运行后，泵下方都有积水。"),
          finding: t("A slow leak at the shaft seal was confirmed.", "确认轴封轻微渗水。"),
          work: t("Replace transfer pump seal", "更换输送泵轴封"),
          outcome: t("Replaced the seal and ran two cycles. No leaks detected.", "已更换轴封，试运行两次，未发现渗漏。"),
          check: t("Pump pressure is steady and the seal is dry.", "水泵压力稳定，轴封无渗漏。"),
        },
        {
          prefix: "RT", asset: t("Rooftop HVAC unit", "屋顶空调机组"),
          inspect: t("Diagnose weak cooling", "排查制冷不足"),
          request: t("The upper floor stays warm in the afternoons.", "下午楼上温度偏高。"),
          finding: t("Dust buildup is restricting air through the coils.", "盘管积灰，通风受阻。"),
          work: t("Clean coils and replace filter", "清洗盘管并更换滤芯"),
          outcome: t("Cleaned the coils and fitted a new filter. Cooling is back in range.", "已清洗盘管并更换滤芯，制冷恢复正常。"),
          check: t("Supply air is cool and the controller shows no faults.", "送风温度正常，控制器无故障。"),
        },
        {
          prefix: "EF", asset: t("Exhaust fan", "排风机"),
          inspect: t("Investigate fan noise", "排查排风机异响"),
          request: t("A high-pitched sound comes from the fan at startup.", "排风机启动时有尖锐异响。"),
          finding: t("The drive belt is worn and slips at startup.", "传动带磨损，启动时打滑。"),
          work: t("Replace fan drive belt", "更换风机传动带"),
          outcome: t("Replaced the belt. The fan now starts quietly.", "已更换传动带，启动时无异响。"),
          check: t("Fan speed is steady and no vibration was reported.", "风机转速稳定，未发现异常振动。"),
        },
      ],
    },
    {
      name: "Mia Torres", slug: "mia-torres", trade: t("Electrical", "电气"), minutes: [510, 645, 870],
      jobs: [
        {
          prefix: "LT", asset: t("Lobby lighting", "大堂照明"),
          inspect: t("Check flickering lights", "检查灯光闪烁"),
          request: t("The light over reception flickers after opening.", "营业后前台上方的灯反复闪烁。"),
          finding: t("One LED driver has intermittent output.", "一台 LED 驱动器输出不稳定。"),
          work: t("Replace lobby LED driver", "更换大堂 LED 驱动器"),
          outcome: t("Fitted a new driver. The light stayed steady during testing.", "已更换驱动器，测试时灯光稳定。"),
          check: t("Reception reports no further flicker.", "前台确认灯光未再闪烁。"),
        },
        {
          prefix: "OS", asset: t("Occupancy sensor", "人体感应器"),
          inspect: t("Check corridor lighting timer", "检查走廊照明延时"),
          request: t("The corridor lights turn off while people are passing.", "有人通行时走廊灯会熄灭。"),
          finding: t("The sensor misses movement near the corner.", "感应器无法覆盖转角区域。"),
          work: t("Adjust sensor coverage", "调整感应范围"),
          outcome: t("Repositioned the sensor. The walk test passed.", "已调整感应器位置，通行测试通过。"),
          check: t("Lighting now covers the full corridor.", "走廊全程照明正常。"),
        },
        {
          prefix: "TC", asset: t("Lighting timer", "照明定时器"),
          inspect: t("Audit exterior light schedule", "核对室外照明时段"),
          request: t("Entry lights stay on well past sunrise.", "日出后入口照明仍长时间开启。"),
          finding: t("The timer loses its schedule after a power interruption.", "定时器断电后无法保留设置。"),
          work: t("Replace lighting timer", "更换照明定时器"),
          outcome: t("New timer installed with the agreed opening hours.", "已安装新定时器，并按约定营业时间设置。"),
          check: t("Lights switch off at the requested time.", "照明按约定时间关闭。"),
        },
      ],
    },
    {
      name: "Marcus Reed", slug: "marcus-reed", trade: t("Plumbing", "给排水"), minutes: [540, 720, 900],
      jobs: [
        {
          prefix: "MX", asset: t("Mixing valve", "混水阀"),
          inspect: t("Check hot water temperature", "检查热水温度"),
          request: t("Water temperature varies at the staff sink.", "员工洗手池的水温忽冷忽热。"),
          finding: t("The mixing valve cartridge sticks.", "混水阀阀芯卡滞。"),
          work: t("Replace mixing valve cartridge", "更换混水阀阀芯"),
          outcome: t("Fitted the new cartridge. Water temperature is stable.", "已更换阀芯，水温稳定。"),
          check: t("Temperature stayed consistent at both taps.", "两个用水点的水温均保持稳定。"),
        },
        {
          prefix: "DR", asset: t("Utility sink drain", "清洗池排水管"),
          inspect: t("Inspect slow drain", "检查排水缓慢问题"),
          request: t("The utility sink drains slowly after cleaning.", "清洁作业结束后水池排水缓慢。"),
          finding: t("Buildup is narrowing the drain line.", "管壁积垢导致排水不畅。"),
          work: t("Clear utility sink drain", "疏通清洗池排水管"),
          outcome: t("Cleared the buildup and verified free flow.", "积垢已清除，排水测试通畅。"),
          check: t("A full sink emptied without a backup.", "整池排水测试无倒灌。"),
        },
        {
          prefix: "CV", asset: t("Supply valve", "供水阀"),
          inspect: t("Trace supply valve drip", "排查供水阀滴水"),
          request: t("Staff found a damp patch below the branch valve.", "工作人员发现支路阀门下方有水迹。"),
          finding: t("Moisture is coming from the valve stem.", "确认渗水来自阀杆。"),
          work: t("Renew supply valve seal", "更换供水阀密封件"),
          outcome: t("Changed the seal and verified normal pressure.", "已更换密封件，压力测试正常。"),
          check: t("The valve and the area below it are dry.", "阀门和下方地面均无水迹。"),
        },
      ],
    },
  ];
}

// A scenario frozen at 11:15 local time. Shift civil dates (not 24-hour
// intervals) so the same business hours and work orders survive DST changes.
export function records(today: Date, lang: "en" | "zh"): Visit[] {
  const t: Translate = (en, zh) => lang === "zh" ? zh : en;
  const at = (day: number, minute: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + day, 0, minute).toISOString();
  const team = roster(t);
  const slots: { day: number; tech: number; minute: number; sequence: number }[] = [];
  const counters = team.map(() => 0);
  for (let day = -30; day <= 14; day++) {
    const extra = (day + 31) % 4;
    team.forEach(({ minutes }, tech) => {
      const count = (tech + day + 30) % team.length < extra ? 3 : 2;
      for (const minute of minutes.slice(0, count)) {
        const delay = day === 0 ? 0 : ((day + 30 + tech + minute / 15) % 3) * 15;
        slots.push({ day, tech, minute: minute + delay, sequence: counters[tech]++ });
      }
    });
  }
  slots.sort((a, b) => a.day - b.day || a.minute - b.minute);
  // Match the pump appointment on the homepage in both languages.
  const anchor = slots.findIndex(s => s.day === 0 && s.tech === 0 && s.minute === 690);
  const history = new Map<string, number>();
  return slots.map(({ day, tech, minute, sequence }, index) => {
    const person = team[tech];
    const site = (sequence - slots[anchor].sequence + tech * 15 + sites.length * 2) % sites.length;
    const [customer_name, nameEn, nameZh, street] = sites[site];
    // Some accounts already had an assessment before this calendar window.
    // After a follow-up the next call concerns another asset at the same site.
    const series = `${person.slug}-${site}`;
    const step = history.get(series) ?? ((site + tech * 2) % 5 === 2 ? 1 : 0);
    const stage = step % 3;
    const job = person.jobs[(site + Math.floor(step / 3)) % person.jobs.length];
    const assetId = `${job.prefix}-${204 + site}`;
    const equipment = `${job.asset} · ${assetId}`;
    const number = 1042 + index - anchor;
    const cancelled = day < 0 && site !== 0 && number % 17 === 0;
    // A postponed visit should resume at the same step on the next booking.
    if (!cancelled) history.set(series, step + 1);
    const finish = minute + (stage === 1 ? (tech === 0 ? 120 : 90) : 60);
    const completed = day < 0 || (day === 0 && finish <= 675);
    const underway = day === 0 && minute <= 675 && !completed;
    const status = cancelled ? "cancelled" : completed ? "completed" : underway ? "in_progress" : "scheduled";
    const tentative = status === "scheduled" && number % 4 === 0;
    const subject = stage === 0 ? job.inspect : stage === 1 ? job.work : t(`${job.asset} follow-up`, `${job.asset}回访`);
    const notes = stage === 0 ? job.request : stage === 1 ? job.finding : job.outcome;
    const result = cancelled ? t("Customer requested a new date. No work performed.", "客户要求改期，未上门。")
      : completed ? (stage === 0 ? job.finding : stage === 1 ? job.outcome : job.check)
      : underway ? t("Technician on site. Field report pending.", "技师已到场，待提交现场记录。")
      : tentative ? t("Waiting for the customer to confirm the time.", "等待客户确认上门时间。")
      : t("Visit confirmed. Field report due after service.", "上门时间已确认，服务后填写现场记录。");
    const created_at = at(Math.min(0, day - 2), 420);
    return {
      id: `visit-${number}`, workspace_id: "acme", resource_id: person.slug,
      resource_name: person.name, resource_type: "technician", trade: person.trade,
      resource_avatar_url: `/marketing/demo-v1/${person.slug}.webp`,
      subject_type: "work_order", subject_id: `order-${number}`, subject_name: subject,
      work_order_number: `WO-${number}`, customerId: `customer-${site + 1}`, customer_name,
      location_name: t(nameEn, nameZh), address: `${street}, Fairview`, equipment, notes, result,
      status, schedule_status: cancelled ? "cancelled" : tentative ? "tentative" : "confirmed",
      start_at: at(day, minute), end_at: at(day, finish), created_at,
      updated_at: cancelled ? at(day, 430) : completed ? at(day, finish) : underway ? at(day, minute) : created_at,
    };
  });
}
