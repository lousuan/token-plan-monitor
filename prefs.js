import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PROVIDER_META} from './providers/meta.js';
import {parseMonthlyResetSpec} from './providers/util.js';
import {
    loadInstances,
    saveInstances,
    makeInstanceId,
    findInstance,
    upsertInstance,
    removeInstance,
    updateInstance,
    setCredentialField,
    resolveName,
} from './providers/credentials-store.js';

const META_BY_TYPE = Object.fromEntries(PROVIDER_META.map(meta => [meta.id, meta]));

// 各类型在「添加服务商」对话框里的一行提示
const TYPE_HINTS = {
    opencodeGo: '控制台或 `opencode auth` 获取的 Go API Key',
    volcengineAgentPlan: 'IAM Access Key / Secret Key',
};

export default class TokenPlanUsagePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(540, 680);

        // ---- 凭据实例存取（所有写操作走不可变 store + saveInstances） ----
        let credPath = '';
        let instances = [];

        // 凭据读写均为异步（EGO 规范：禁止同步文件 IO）；
        // credPath 同步先算好，保存时始终有正确路径。
        const reload = async () => {
            credPath = settings.get_string('credentials-path')
                || `${this.path}/credentials.json`;
            instances = await loadInstances(credPath);
        };

        const save = async () => {
            try {
                await saveInstances(credPath, instances);
                return true;
            } catch (e) {
                // 不输出任何凭据内容
                console.error(`token-plan-usage: 凭据保存失败：${e?.message ?? e}`);
                window.add_toast(new Adw.Toast({
                    title: '凭据保存失败，请检查文件路径与权限',
                    timeout: 4,
                }));
                return false;
            }
        };

        // PreferencesWindow 内部自带 NavigationView，根页用 add()，
        // 服务商子页用 push_subpage()，返回按钮由 Adw 自动提供。
        const page = new Adw.PreferencesPage({
            title: 'Token Plan Usage',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        // ---- 服务商列表：每行一个实例，右侧小箭头，点击进入子页 ----
        const providersGroup = new Adw.PreferencesGroup({
            title: '服务商',
            description: '点击列表项编辑服务商；同一类型可以添加多个实例。',
        });

        const addButton = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            valign: Gtk.Align.CENTER,
            tooltip_text: '添加服务商',
        });
        addButton.add_css_class('flat');
        providersGroup.set_header_suffix(addButton);
        page.add(providersGroup);

        let instanceRows = [];
        const refreshList = () => {
            for (const row of instanceRows)
                providersGroup.remove(row);
            instanceRows = [];
            for (const inst of instances) {
                const meta = META_BY_TYPE[inst.type];
                if (!meta)
                    continue;
                const row = new Adw.ActionRow({
                    title: resolveName(inst, meta),
                    subtitle: meta.defaultName, // 类型在列表中可见
                    activatable: true,
                });
                row.add_suffix(new Gtk.Image({
                    icon_name: 'go-next-symbolic',
                    valign: Gtk.Align.CENTER,
                }));
                row.connect('activated', () => {
                    // 凭据路径可能刚改过：打开子页前从磁盘重新加载
                    reload().then(() => {
                        refreshList();
                        window.push_subpage(this._buildProviderSubpage(
                            window, settings, inst.id, () => instances, applyUpdate));
                    });
                });
                providersGroup.add(row);
                instanceRows.push(row);
            }
        };

        const applyUpdate = next => {
            instances = next;
            save().then(ok => ok && refreshList());
        };

        addButton.connect('clicked', () => {
            const dialog = this._buildTypeDialog(meta => {
                reload().then(() => {
                    const inst = {
                        id: makeInstanceId(instances, meta.id),
                        type: meta.id,
                        name: '',
                        abbr: '',
                        credentials: {},
                    };
                    instances = upsertInstance(instances, inst);
                    save().then(ok => {
                        if (!ok)
                            return;
                        refreshList();
                        window.push_subpage(this._buildProviderSubpage(
                            window, settings, inst.id, () => instances, applyUpdate));
                    });
                });
            });
            dialog.present(window);
        });

        reload().then(() => refreshList());

        // ---- 通用 ----
        const group = new Adw.PreferencesGroup({
            title: '通用',
            description: '设置凭据文件位置和自动刷新频率。',
        });
        page.add(group);

        const pathRow = new Adw.EntryRow({
            title: '凭据文件路径',
            show_apply_button: true,
        });
        pathRow.set_tooltip_text('留空表示使用扩展目录下的 credentials.json');
        settings.bind('credentials-path', pathRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(pathRow);

        const intervalRow = new Adw.SpinRow({
            title: '刷新间隔（秒）',
            subtitle: '自动刷新用量的时间间隔，最短 60 秒',
            adjustment: new Gtk.Adjustment({
                lower: 60,
                upper: 3600,
                step_increment: 30,
                page_increment: 300,
                value: settings.get_int('refresh-interval'),
            }),
            numeric: true,
        });
        settings.bind('refresh-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(intervalRow);

        const rotateRow = new Adw.SpinRow({
            title: '顶栏轮换间隔（秒）',
            subtitle: '顶栏轮换显示各服务商用量的时间间隔，最短 2 秒',
            adjustment: new Gtk.Adjustment({
                lower: 2,
                upper: 120,
                step_increment: 1,
                page_increment: 10,
                value: settings.get_int('rotate-interval'),
            }),
            numeric: true,
        });
        settings.bind('rotate-interval', rotateRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(rotateRow);

        // ---- 安全提示 ----
        const safetyGroup = new Adw.PreferencesGroup({
            title: '安全提示',
            description: '凭据文件包含各服务商的访问密钥，请将文件权限设为 600（仅本人可读写），并避免随其他文件外发。扩展只会查询凭据中已配置的服务商，不会访问其他账号。密钥只保存在凭据文件中，不会写入扩展设置。',
        });
        page.add(safetyGroup);

        const locationRow = new Adw.ActionRow({
            title: '默认凭据位置',
            subtitle: '留空路径时使用扩展目录下的 credentials.json',
            icon_name: 'folder-symbolic',
        });
        safetyGroup.add(locationRow);

        const scopeRow = new Adw.ActionRow({
            title: '查询范围',
            subtitle: '仅查询凭据文件中已配置的服务商，凭据之外的信息不会被读取或上传',
            icon_name: 'security-high-symbolic',
        });
        safetyGroup.add(scopeRow);
    }

    // 「添加服务商」对话框：列出全部受支持的类型
    _buildTypeDialog(onPick) {
        const group = new Adw.PreferencesGroup();
        group.set_margin_start(12);
        group.set_margin_end(12);
        group.set_margin_top(12);
        group.set_margin_bottom(12);

        const dialog = new Adw.Dialog({
            content_width: 400,
            content_height: 440,
        });

        for (const meta of PROVIDER_META) {
            const row = new Adw.ActionRow({
                title: meta.defaultName,
                subtitle: TYPE_HINTS[meta.id] ?? '',
                activatable: true,
            });
            row.connect('activated', () => {
                dialog.close();
                onPick(meta);
            });
            group.add(row);
        }

        const toolbar = new Adw.ToolbarView();
        const header = new Adw.HeaderBar();
        header.set_title_widget(new Adw.WindowTitle({title: '添加服务商'}));
        toolbar.add_top_bar(header);
        toolbar.set_content(group);
        dialog.set_child(toolbar);
        return dialog;
    }

    // 服务商子页：名称 / 缩写 / 凭据字段 / 存储说明 / 删除
    _buildProviderSubpage(window, settings, instanceId, getInstances, applyUpdate) {
        const inst = findInstance(getInstances(), instanceId);
        const meta = META_BY_TYPE[inst?.type];
        const title = () => resolveName(findInstance(getInstances(), instanceId), meta);

        const page = new Adw.PreferencesPage();
        const titleWidget = new Adw.WindowTitle({title: title()});

        const group = new Adw.PreferencesGroup();
        page.add(group);

        const nameRow = new Adw.EntryRow({
            title: '名称',
            show_apply_button: true,
        });
        nameRow.set_tooltip_text(`留空恢复默认 ${meta.defaultName}，修改后立即生效`);
        nameRow.set_text(inst?.name ?? '');
        nameRow.connect('apply', () => {
            applyUpdate(updateInstance(getInstances(), instanceId,
                {name: nameRow.get_text().trim()}));
            subpage.set_title(title());
            if (titleWidget)
                titleWidget.set_title(title());
        });
        group.add(nameRow);

        const abbrRow = new Adw.EntryRow({
            title: '缩写',
            show_apply_button: true,
        });
        abbrRow.set_tooltip_text(`顶栏轮换显示时使用的缩写，留空恢复默认 ${meta.abbreviationDefault}，最长显示 8 个字符`);
        abbrRow.set_text(inst?.abbr ?? '');
        abbrRow.connect('apply', () => {
            applyUpdate(updateInstance(getInstances(), instanceId,
                {abbr: abbrRow.get_text().trim()}));
        });
        group.add(abbrRow);

        // OpenCode Go 的官方接口会返回月窗口 resetsAt，不提供手动月重置选项。
        // 其他类型仍可配置：接口查不到月度重置时间时，按“每月 N 日 HH:MM:SS”计算。
        if (meta.id !== 'opencodeGo') {
            const twoDigits = n => (n < 10 ? `0${n}` : `${n}`);
            const formatResetSpec = spec => {
                const parsed = parseMonthlyResetSpec(spec);
                if (parsed === null)
                    return '未配置';
                return `每月 ${parsed.day} 日 ${twoDigits(parsed.hh)}:${twoDigits(parsed.mm)}:${twoDigits(parsed.ss)}`;
            };

            const monthResetRow = new Adw.ActionRow({
                title: '月度重置时间（可选）',
                subtitle: formatResetSpec(inst?.monthlyReset ?? inst?.monthlyResetDay),
                activatable: true,
            });
            monthResetRow.set_tooltip_text('接口查不到月度重置时间时使用：每月 N 日的指定时刻');
            group.add(monthResetRow);

            // ---- 弹出选择器：日历（只取日）+ 时分秒微调 + 清除/确定 ----
            const popover = new Gtk.Popover({
                has_arrow: true,
                autohide: true,
            });
            popover.set_parent(monthResetRow);

            const popBox = new Gtk.Box({
                orientation: Gtk.Orientation.VERTICAL,
                spacing: 12,
                margin_top: 12,
                margin_bottom: 12,
                margin_start: 12,
                margin_end: 12,
            });
            popover.set_child(popBox);

            const calendar = new Gtk.Calendar();
            popBox.append(calendar);

            const timeBox = new Gtk.Box({
                orientation: Gtk.Orientation.HORIZONTAL,
                spacing: 6,
                halign: Gtk.Align.CENTER,
            });
            popBox.append(timeBox);

            const makeSpin = (max, step) => {
                const spin = new Gtk.SpinButton({
                    adjustment: new Gtk.Adjustment({
                        lower: 0,
                        upper: max,
                        step_increment: step,
                        page_increment: step * 5,
                    }),
                    numeric: true,
                    width_chars: 3,
                });
                return spin;
            };
            const hourSpin = makeSpin(23, 1);
            const minuteSpin = makeSpin(59, 1);
            const secondSpin = makeSpin(59, 5);
            for (const [spin, unit] of [[hourSpin, '时'], [minuteSpin, '分'], [secondSpin, '秒']]) {
                timeBox.append(spin);
                timeBox.append(new Gtk.Label({label: unit, valign: Gtk.Align.CENTER}));
            }

            const buttonBox = new Gtk.Box({
                orientation: Gtk.Orientation.HORIZONTAL,
                spacing: 6,
                halign: Gtk.Align.END,
            });
            popBox.append(buttonBox);

            const clearButton = new Gtk.Button({label: '清除'});
            const okButton = new Gtk.Button({label: '确定'});
            okButton.add_css_class('suggested-action');
            buttonBox.append(clearButton);
            buttonBox.append(okButton);

            // 每次打开时用已保存的值初始化日历与时分秒
            popover.connect('show', () => {
                const parsed = parseMonthlyResetSpec(
                    findInstance(getInstances(), instanceId)?.monthlyReset);
                if (parsed !== null)
                    calendar.day = parsed.day;
                else
                    calendar.day = new Date().getDate();
                hourSpin.value = parsed?.hh ?? 0;
                minuteSpin.value = parsed?.mm ?? 0;
                secondSpin.value = parsed?.ss ?? 0;
            });

            monthResetRow.connect('activated', () => popover.popup());

            clearButton.connect('clicked', () => {
                applyUpdate(updateInstance(getInstances(), instanceId,
                    {monthlyReset: null}));
                monthResetRow.set_subtitle('未配置');
                popover.popdown();
            });

            okButton.connect('clicked', () => {
                const spec = `${calendar.day} ${twoDigits(hourSpin.value)}`
                    + `:${twoDigits(minuteSpin.value)}:${twoDigits(secondSpin.value)}`;
                applyUpdate(updateInstance(getInstances(), instanceId,
                    {monthlyReset: spec}));
                monthResetRow.set_subtitle(formatResetSpec(spec));
                popover.popdown();
            });
        }

        for (const field of meta.credentialFields)
            group.add(this._buildCredentialRow(instanceId, field, getInstances, applyUpdate));

        const storageGroup = new Adw.PreferencesGroup();
        page.add(storageGroup);

        const noteRow = new Adw.ActionRow({
            title: '凭据存储',
            subtitle: '凭据保存在本地 credentials.json（权限 600），不会写入 GSettings。',
            icon_name: 'dialog-password-symbolic',
        });
        storageGroup.add(noteRow);

        // ---- 删除 ----
        const dangerGroup = new Adw.PreferencesGroup();
        page.add(dangerGroup);

        const deleteRow = new Adw.ActionRow({
            title: '删除此服务商',
            activatable: true,
        });
        deleteRow.add_prefix(new Gtk.Image({icon_name: 'user-trash-symbolic'}));
        deleteRow.connect('activated', () => {
            const alert = new Adw.AlertDialog({
                heading: '删除此服务商？',
                body: `将删除「${title()}」及其凭据，此操作不可撤销。`,
            });
            alert.add_response('cancel', '取消');
            alert.add_response('delete', '删除');
            alert.set_response_appearance('delete', Adw.ResponseAppearance.DESTRUCTIVE);
            alert.set_default_response('cancel');
            alert.set_close_response('cancel');
            alert.connect('response', (dialog, response) => {
                if (response !== 'delete')
                    return;
                applyUpdate(removeInstance(getInstances(), instanceId));
                window.pop_subpage();
            });
            alert.present(window);
        });
        dangerGroup.add(deleteRow);

        // PreferencesWindow 的内部导航不会为子页提供头部，
        // 需要自己用 ToolbarView + HeaderBar 提供返回按钮和标题。
        const header = new Adw.HeaderBar({
            show_back_button: true,
            title_widget: titleWidget,
        });
        const toolbarView = new Adw.ToolbarView();
        toolbarView.add_top_bar(header);
        toolbarView.set_content(page);

        const subpage = new Adw.NavigationPage({
            title: title(),
            child: toolbarView,
        });
        return subpage;
    }

    // 凭据字段：密钥默认掩码显示（右侧自带可见性切换），点应用后保存；
    // 空值表示删除该字段
    _buildCredentialRow(instanceId, field, getInstances, applyUpdate) {
        const RowClass = field.secret ? Adw.PasswordEntryRow : Adw.EntryRow;
        const row = new RowClass({
            title: field.label,
            show_apply_button: true,
        });
        const current = findInstance(getInstances(), instanceId)?.credentials?.[field.key];
        row.set_text(current === null || current === undefined ? '' : String(current));
        row.connect('apply', () => {
            applyUpdate(setCredentialField(getInstances(), instanceId,
                field.key, row.get_text()));
        });
        return row;
    }
}
