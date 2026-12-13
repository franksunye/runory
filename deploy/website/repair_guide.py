"""English and Simplified Chinese copy for the repair setup guide."""

GUIDE = {
    "en": {
        "title": "How to set up a repair workflow with an AI agent | Runory",
        "description": (
            "Try a sample repair in Runory. Preview the Field Service template, assign the owner "
            "or a field technician and verify the appointment on the calendar."
        ),
        "label": "AI setup guide",
        "heading": "Set up a repair workflow with your AI agent",
        "intro": (
            "“The kitchen sink is leaking at 2 Test Street, Unit 4. Can you come between 10 and 11? "
            "Please use the side entrance.” Try Pat’s fictional request in a private test workspace. "
            "In this example, Pat confirms March 19, 2030, from 10:00 to 11:00 UTC."
        ),
        "steps": [
            (
                "Check the connection",
                "This guide follows the v0.9.0 source interface. Check your release, workspace ID "
                "and actual tool schemas in a client that runs Runory’s MCP server over stdio.",
            ),
            (
                "Get the owner’s approval",
                "Ask the agent to show what it will install or reuse, who will take the job and "
                "which permissions it needs. Keep credentials out of the request and wait for approval before making changes.",
            ),
            (
                "Verify one appointment",
                "Match the visit to the technician’s calendar. Stop and report any missing tool, "
                "permission or verification result.",
            ),
        ],
        "sections": [
            (
                "Preview the Field Service template",
                "As a workspace admin with `workspace:read`, run `starter.plan` and `starter.readiness` "
                "even if `pack.list` is empty. Check `small-business-field-service@1.0.0`, `fsm-pack@1.2.0`, "
                "the 11 modules, permission groups and completion form. Resolve plan blockers and preview "
                "again. After approval, run `starter.apply` with the reviewed template ID and version. "
                "This also requires `extensions:manage` and adds no demo jobs or members. Verify "
                "installed actions with `workspace.capabilities`.",
            ),
            (
                "Link the person doing the repair",
                "Reuse the correct technician link. For an unlinked profile, use `technician.configure_dispatch` "
                "with its ID and current version. Use `technician.create_dispatchable` only if no profile exists. "
                "Both require approval, `records:write` and the relevant business permission. If the owner "
                "takes the job, use their authorized key and omit `userId`. For a team, verify both members’ "
                "roles and supply the field technician’s `userId`. Check that person’s scheduling resource is active.",
            ),
            (
                "Optional access notes for this job",
                "Keep “Use the side entrance” on this work order. Put permanent instructions on the service "
                "site and leave out access codes. Use `object.inspect` to look for `work_order.access_notes`. "
                "If missing, propose a text field at `work_order.form.basic_fields.after`. Validate with "
                "`extension.plan` and show the owner the `work_order_form` change in `extension.preview`. "
                "After approval, send the same plan to `extension.apply` and verify the field.",
            ),
            (
                "Create one work order and dispatch the visit",
                "Recheck `starter.readiness`. Once ready, link the sample customer, Pat’s contact and the service "
                "address to one “Kitchen sink leak” work order. The owner can authorize their agent to dispatch, "
                "or the dispatcher can use their own session. Check `record.commands` and read the version with `record.get`. "
                "Run `work_order.triage`, then `work_order.create_visit` with the updated version, technician "
                "record ID and both agreed UTC times. Use a separate idempotency key for each command.",
            ),
            (
                "Check the reservation before promising a time",
                "Match the order, visit, assignment and reservation IDs. Report a `tentative` slot as tentative "
                "even if the visit is `scheduled`. Look for one conflict-free reservation with the right technician, "
                "times and `readBack.schedule.status` of `confirmed`. If only verification fails, keep the receipt "
                "and check the calendar. Never dispatch again to verify. If a command response is lost, retry with "
                "identical inputs and key. On a version conflict, reread and reassess.",
            ),
            (
                "What the local tests showed",
                "In automated SQLite tests with synthetic data, the owner’s workflow produced a confirmed reservation "
                "over stdio MCP. In a separate workspace, the dispatcher booked the visit. The assigned "
                "technician could read the job and notes but could not dispatch. Verify your own client, "
                "hosted setup and mobile devices separately. Authorized people still submit field evidence, "
                "review the work and mark it complete.",
            ),
        ],
    },
    "zh": {
        "title": "如何用 AI 智能体搭建上门维修流程 | Runory",
        "description": (
            "用一笔模拟报修单试用 Runory。预览现场服务模板，安排负责人亲自上门或由调度员派单，"
            "再核实技师的日历是否已为这次上门留出时间。"
        ),
        "label": "上门服务指南",
        "heading": "用 AI 智能体搭建上门维修流程",
        "intro": (
            "“测试路 2 号 4 号房的厨房水槽漏水了，能在 10 点到 11 点之间来吗？请走侧门。”"
            "在私有测试工作区里，用这条虚构的报修请求试一遍。示例中，联系人小林确认的上门时间是 "
            "2030 年 3 月 19 日 10:00 至 11:00（UTC）。"
        ),
        "steps": [
            (
                "检查连接",
                "本指南以 v0.9.0 源码中的接口为准。使用支持通过 stdio 启动 Runory MCP 服务的客户端，"
                "核对实际版本、工作区 ID 和工具参数。",
            ),
            (
                "请负责人审批",
                "让智能体列出要安装和复用的内容、上门人选以及所需权限。请勿在请求中填写密钥，等负责人批准后再做更改。",
            ),
            (
                "核实这次预约",
                "将上门记录与技师的日历逐项核对。缺少工具、权限或核验结果时，先停下来说明原因。",
            ),
        ],
        "sections": [
            (
                "预览现场服务模板",
                "工作区管理员使用具有 `workspace:read` 权限的密钥运行 `starter.plan` 和 `starter.readiness`，"
                "即使 `pack.list` 为空也可以预览。核对 `small-business-field-service@1.0.0`、"
                "`fsm-pack@1.2.0`、11 个模块、权限组和完工表单。如有问题阻止安装，请先解决再预览。"
                "获得批准后，使用已核对的模板 ID 和版本调用 `starter.apply`，此操作还需要 `extensions:manage` 权限。"
                "系统不会添加示例工单或新成员。用 `workspace.capabilities` 核实已安装的操作。",
            ),
            (
                "关联上门技师",
                "先查找并复用已有的技师关联。若已有档案但尚未关联，用档案 ID 和当前版本调用 "
                "`technician.configure_dispatch`。仅在没有档案时使用 `technician.create_dispatchable`。"
                "两种操作均需负责人批准、`records:write` 和相应业务权限。负责人亲自上门时，使用本人的授权密钥并省略 "
                "`userId`。团队派单时，先核实调度员和技师的角色，再指定技师本人的 `userId`。确认关联的排班资源已启用。",
            ),
            (
                "为本次上门添加进门说明（可选）",
                "将“请走侧门”写在本次工单上，长期有效的说明放在服务地点，切勿填写门禁密码。先用 "
                "`object.inspect` 检查是否已有 `work_order.access_notes`。若没有，提议在 "
                "`work_order.form.basic_fields.after` 位置添加文本字段。用 `extension.plan` 验证方案，"
                "再通过 `extension.preview` 向负责人展示 `work_order_form` 的变化。获批后将同一方案提交给 "
                "`extension.apply`，并核实字段。",
            ),
            (
                "建立一张工单并派单",
                "再次运行 `starter.readiness`。确认就绪后，将模拟客户、联系人小林和服务地址关联到同一张“厨房水槽漏水”工单。"
                "负责人可授权智能体派单，调度员也可用自己的账号派单。用 `record.commands` 查看可用操作，"
                "用 `record.get` 读取工单版本。先调用 `work_order.triage` 评估报修请求，再用新版本、技师档案 ID 和约定的 "
                "UTC 起止时间调用 `work_order.create_visit`。两条命令分别使用不同的幂等键。",
            ),
            (
                "向客户确认时间前，先查日历",
                "核对工单、上门记录、派单和预约的 ID。上门记录显示 `scheduled` 时，日历上仍可能是暂定状态 "
                "`tentative`。只有技师和时间相符、时段无冲突、恰有一条预约且 `readBack.schedule.status` 为 "
                "`confirmed`，才能说已订妥。命令成功但核验失败时，保留回执并查看日历，避免重复派单。"
                "若命令响应丢失，使用原参数和原幂等键重试。遇到版本冲突，先读取最新状态再决定。",
            ),
            (
                "本地测试验证了什么",
                "本地 SQLite 自动化测试使用模拟数据。负责人亲自上门的流程通过 stdio MCP 获得了已确认的预约。"
                "另一个工作区由调度员派单，接单技师能查看工单和进门说明，但没有派单权限。"
                "实际使用的客户端、托管环境和移动设备仍需分别验证。现场取证、审核和完工确认由有权限的人员负责。",
            ),
        ],
    },
}
