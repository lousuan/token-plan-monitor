import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {formatProviderTopbarSegments, canonicalSlots} from './panel-format.js';

const MIN_INTERVAL = 60;
const MIN_ROTATE_INTERVAL = 2;
const WARN_REMAINING = 30;
const CRIT_REMAINING = 10;

// 阈值基于剩余百分比：≤10 危急，≤30 警告，其余正常
// 返回 'tpu-ok' | 'tpu-warning' | 'tpu-critical'
function thresholdClass(remaining) {
    if (remaining <= CRIT_REMAINING)
        return 'tpu-critical';
    if (remaining <= WARN_REMAINING)
        return 'tpu-warning';
    return 'tpu-ok';
}

function twoDigits(n) {
    return n < 10 ? `0${n}` : `${n}`;
}

function formatClock(date) {
    return `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

// 重置文案：只显示剩余时间，不带绝对日期时间
// 过期 → 即将重置；<1h → 35分钟后重置；<1d → 4小时20分钟后重置；≥1d → 6天4小时后重置
function formatReset(resetAt) {
    let ts;
    if (typeof resetAt === 'number')
        ts = resetAt < 1e12 ? resetAt * 1000 : resetAt;
    else if (typeof resetAt === 'string')
        ts = Date.parse(resetAt);
    if (!Number.isFinite(ts))
        return '';
    const diff = ts - Date.now();
    if (diff <= 0)
        return '即将重置';
    if (diff < 3600e3)
        return `${Math.ceil(diff / 60000)}分钟后重置`;
    if (diff < 24 * 3600e3) {
        const h = Math.floor(diff / 3600e3);
        const m = Math.floor((diff % 3600e3) / 60000);
        return m > 0 ? `${h}小时${m}分钟后重置` : `${h}小时后重置`;
    }
    const d = Math.floor(diff / 86400e3);
    const h = Math.floor((diff % 86400e3) / 3600e3);
    return h > 0 ? `${d}天${h}小时后重置` : `${d}天后重置`;
}

// 压缩错误信息，避免把冗长或敏感内容带进界面
function shortError(error) {
    if (!error)
        return '未知错误';
    let text = (error.message ?? String(error)).trim();
    const nl = text.indexOf('\n');
    if (nl >= 0)
        text = text.slice(0, nl);
    if (text.length > 60)
        text = `${text.slice(0, 60)}…`;
    return text || '未知错误';
}

// 进度条用 St.DrawingArea 直接绘制：不修改任何子控件样式/布局，
// 避免“布局 → 改样式 → 再布局”的反馈循环（曾导致菜单打开时 CPU 满载）。
const BAR_RADIUS = 3;
const BAR_COLORS = {
    'tpu-ok': [0x33 / 255, 0xd1 / 255, 0x7a / 255],
    'tpu-warning': [0xe5 / 255, 0xa5 / 255, 0x0a / 255],
    'tpu-critical': [0xe0 / 255, 0x1b / 255, 0x24 / 255],
    'tpu-fill': [0x35 / 255, 0x84 / 255, 0xe4 / 255],
};

const UsageBar = GObject.registerClass(class UsageBar extends St.DrawingArea {
    _init(fillPercent, colorClass) {
        super._init({
            style_class: 'tpu-bar',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._fillPercent = Math.max(0, Math.min(100, fillPercent));
        this._color = BAR_COLORS[colorClass] ?? BAR_COLORS['tpu-fill'];
        // St.DrawingArea 用 repaint 信号（GNOME 46 起没有 draw 信号）；
        // 尺寸变化时 St 会自动触发重绘，这里只需在信号里绘制。
        this.connect('repaint', () => this._drawBar());
    }

    _drawBar() {
        const cr = this.get_context();
        try {
            const [width, height] = this.get_surface_size();
            if (width <= 0 || height <= 0)
                return;
            const radius = Math.min(BAR_RADIUS, height / 2);
            // 轨道
            this._roundedRect(cr, 0, 0, width, height, radius);
            cr.setSourceRGBA(0.5, 0.5, 0.5, 0.25);
            cr.fill();
            // 填充
            const fillWidth = Math.round(width * this._fillPercent / 100);
            if (fillWidth > 0) {
                this._roundedRect(cr, 0, 0, fillWidth, height,
                    Math.min(radius, fillWidth / 2));
                cr.setSourceRGBA(...this._color, 1.0);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    _roundedRect(cr, x, y, w, h, r) {
        const rr = Math.max(0, Math.min(r, w / 2, h / 2));
        cr.newSubPath();
        cr.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0);
        cr.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2);
        cr.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI);
        cr.arc(x + rr, y + rr, rr, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
    }
});

const UsageIndicator = GObject.registerClass(class UsageIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'AI 用量', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._service = null;
        this._backendError = null;

        this._results = null;      // 最近一次成功的服务商结果
        this._lastUpdated = null;  // 最近一次成功的更新时间
        this._refreshError = null; // 最近一次刷新错误（顶栏状态用）
        this._refreshing = false;
        this._cancellable = null;
        this._generation = 0;
        this._lastRefreshMs = 0;
        this._timerId = 0;
        this._rotateTimerId = 0;
        this._rotateIndex = 0;
        this._fileMonitor = null;   // 凭据文件监视：设置页保存后自动刷新
        this._monitorId = 0;
        this._refreshDebounceId = 0;
        this._destroyed = false;

        // 顶栏分段容器：缩写/标签保持面板默认色，百分比按各自阈值着色
        this._topbarBox = new St.BoxLayout({
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'tpu-label tpu-topbar',
        });
        this.add_child(this._topbarBox);
        this._rebuildTopbarChildren([{text: 'AI …', role: 'plain'}]);
        this.set_accessible_name('AI 用量：正在获取');

        // 菜单整体加宽，卡片之间有呼吸空间
        this.menu.box.add_style_class_name('tpu-menu');
        // 菜单左边缘对齐顶栏内容的左边缘；默认按按钮中心定位，
        // 像本扩展这种较宽的指示器会把弹窗明显往右推。
        this.menu.setSourceAlignment(0.0);

        // 尚未拿到数据时的初始菜单
        this._showMessage('正在获取用量…');

        this._menuOpenId = this.menu.connect('open-state-changed', (menu, open) => {
            // 数据较新时不再发起网络刷新：每次点开都重建菜单会明显卡顿
            if (open && Date.now() - this._lastRefreshMs > 15000)
                this._refresh();
        });
        this._intervalId = this._settings.connect('changed::refresh-interval', () => {
            this._restartTimer();
        });
        this._rotateIntervalId = this._settings.connect('changed::rotate-interval', () => {
            this._restartRotateTimer();
        });
        this._credsId = this._settings.connect('changed::credentials-path', () => {
            this._syncFileMonitor();
            this._refresh();
        });
    }

    async start() {
        try {
            const mod = await import('./providers/service.js');
            this._service = new mod.UsageService(this._extension.path);
        } catch (e) {
            this._backendError = e;
            console.error(`token-plan-usage: 后端加载失败：${shortError(e)}`);
        }
        if (this._destroyed)
            return;
        this._syncFileMonitor();
        this._restartTimer();
        this._startRotateTimer();
        await this._refresh();
    }

    // 监视凭据文件：设置页保存（或手工编辑 JSON）后自动刷新，
    // 不必等定时周期或点开菜单。监视失败时退回纯定时刷新。
    _syncFileMonitor() {
        if (this._fileMonitor) {
            if (this._monitorId) {
                this._fileMonitor.disconnect(this._monitorId);
                this._monitorId = 0;
            }
            this._fileMonitor.cancel();
            this._fileMonitor = null;
        }
        const credPath = this._settings.get_string('credentials-path')
            || `${this._extension.path}/credentials.json`;
        try {
            this._fileMonitor = Gio.File.new_for_path(credPath)
                .monitor_file(Gio.FileMonitorFlags.NONE, null);
        } catch (e) {
            return;
        }
        this._monitorId = this._fileMonitor.connect('changed',
            (monitor, file, otherFile, eventType) => {
                if (eventType !== Gio.FileMonitorEvent.CHANGED
                    && eventType !== Gio.FileMonitorEvent.CHANGES_DONE_HINT
                    && eventType !== Gio.FileMonitorEvent.CREATED
                    && eventType !== Gio.FileMonitorEvent.DELETED)
                    return;
                this._scheduleRefreshSoon();
            });
    }

    // 合并短时间内的多次文件事件，1 秒后统一刷新一次
    _scheduleRefreshSoon() {
        if (this._destroyed || this._refreshDebounceId)
            return;
        this._refreshDebounceId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, 1, () => {
                this._refreshDebounceId = 0;
                this._refresh();
                return GLib.SOURCE_REMOVE;
            });
    }

    // 顶栏轮换计时器：与刷新计时器相互独立，间隔可在设置中配置
    _startRotateTimer() {
        if (this._rotateTimerId)
            return;
        const interval = Math.max(MIN_ROTATE_INTERVAL, this._settings.get_int('rotate-interval'));
        this._rotateTimerId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, interval, () => {
                this._rotateIndex += 1;
                this._renderTopbar();
                return GLib.SOURCE_CONTINUE;
            });
    }

    _restartRotateTimer() {
        if (this._rotateTimerId) {
            GLib.Source.remove(this._rotateTimerId);
            this._rotateTimerId = 0;
        }
        this._startRotateTimer();
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
        const interval = Math.max(MIN_INTERVAL, this._settings.get_int('refresh-interval'));
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    async _refresh() {
        if (this._destroyed || this._refreshing)
            return;
        this._refreshing = true;
        const gen = ++this._generation;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        try {
            if (this._backendError)
                throw this._backendError;
            const credPath = this._settings.get_string('credentials-path');
            const results = await this._service.refresh(credPath, cancellable);
            if (this._destroyed || gen !== this._generation || cancellable.is_cancelled())
                return;
            this._results = Array.isArray(results) ? results : [];
            this._lastUpdated = new Date();
            this._lastRefreshMs = Date.now();
            this._render(this._results, null);
        } catch (e) {
            if (this._destroyed || gen !== this._generation || cancellable.is_cancelled())
                return;
            console.error(`token-plan-usage: 刷新失败：${shortError(e)}`);
            // 刷新失败时保留上次成功的数据
            this._render(this._results, e);
        } finally {
            if (gen === this._generation) {
                this._refreshing = false;
                this._cancellable = null;
            }
        }
    }

    // 重建顶栏分段子标签；旧子节点全部销毁，避免泄漏
    _rebuildTopbarChildren(segments) {
        for (const child of [...this._topbarBox.get_children()])
            child.destroy();
        for (const segment of segments) {
            const label = new St.Label({
                text: segment.text,
                y_align: Clutter.ActorAlign.CENTER,
            });
            // 只有百分比按自身剩余量着色并加粗；∞ 按 ok 色；缩写与标签保持默认色
            if (segment.role === 'percent') {
                label.add_style_class_name('tpu-percent');
                label.add_style_class_name(
                    segment.infinite ? 'tpu-ok' : thresholdClass(segment.percent));
            }
            this._topbarBox.add_child(label);
        }
    }

    _setTopbar(segments, accessible) {
        this._rebuildTopbarChildren(segments);
        this.set_accessible_name(accessible);
    }

    // 顶栏：轮换显示当前成功服务商；失败不占用轮换（只要有成功者），
    // 全部失败保留 AI !，未配置 AI --，加载中 AI …。
    _renderTopbar() {
        const results = this._results;
        const okProviders = (results ?? []).filter(r => r && r.status === 'ok');

        if (okProviders.length > 0) {
            if (this._rotateIndex >= okProviders.length || this._rotateIndex < 0)
                this._rotateIndex = 0;
            const provider = okProviders[this._rotateIndex];
            const segments = formatProviderTopbarSegments(provider);
            const text = segments.map(s => s.text).join(' ');
            const name = provider.name ?? provider.id ?? '服务商';
            this._setTopbar(segments, `AI 用量，${name}：${text}`);
        } else if (results !== null && results.length === 0) {
            this._setTopbar([{text: 'AI --', role: 'plain'}], 'AI 用量：未配置服务商');
        } else if (results === null && !this._refreshError) {
            this._setTopbar([{text: 'AI …', role: 'plain'}], 'AI 用量：正在获取');
        } else {
            this._setTopbar([{text: 'AI !', role: 'plain'}], 'AI 用量：刷新失败');
        }
    }

    _render(results, refreshError) {
        // ---- 顶栏 ----
        this._refreshError = refreshError ?? null;
        this._renderTopbar();

        // ---- 弹出菜单 ----
        this.menu.removeAll();

        if (results === null && !refreshError) {
            this._showMessage('正在获取用量…');
        } else if (results === null || results.length === 0) {
            this._showMessage(refreshError
                ? `刷新失败：${shortError(refreshError)}`
                : '没有已配置的服务商。请在设置中确认凭据文件。');
        } else {
            for (const provider of results)
                this.menu.addMenuItem(this._buildProviderItem(provider));

            if (refreshError) {
                const note = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
                note.add_child(new St.Label({
                    text: `本次刷新失败：${shortError(refreshError)}，显示的是上次数据。`,
                    style_class: 'tpu-error',
                    x_expand: true,
                }));
                this.menu.addMenuItem(note);
            }
        }

        // ---- 底部信息与操作 ----
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        if (this._lastUpdated) {
            const meta = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
            meta.add_child(new St.Label({
                text: `更新于 ${formatClock(this._lastUpdated)}`,
                style_class: 'tpu-meta',
                x_expand: true,
            }));
            this.menu.addMenuItem(meta);
        }

        const refreshItem = new PopupMenu.PopupMenuItem('立即刷新');
        refreshItem.connect('activate', () => this._refresh());
        this.menu.addMenuItem(refreshItem);

        const settingsItem = new PopupMenu.PopupMenuItem('设置');
        settingsItem.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(settingsItem);
    }

    _showMessage(text) {
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        item.add_child(new St.Label({
            text,
            style_class: 'tpu-meta',
            x_expand: true,
        }));
        this.menu.addMenuItem(item);
    }

    // 每个服务商一张卡片：左列名称/套餐，右列固定宽度进度条
    _buildProviderItem(provider) {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'tpu-card',
        });
        const inner = new St.BoxLayout({
            x_expand: true,
            style_class: 'tpu-card-inner',
        });
        item.add_child(inner);

        // 左列：实例显示名，下方小字为 类型 · 套餐（类型必须可见）
        const side = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'tpu-card-side',
            y_align: Clutter.ActorAlign.CENTER,
        });
        side.add_child(new St.Label({
            text: provider.name ?? provider.id ?? '服务商',
            style_class: 'tpu-provider-name',
        }));
        const subtitle = `${provider.typeName ?? ''}${provider.plan ? ` · ${provider.plan}` : ''}`.trim();
        if (subtitle) {
            side.add_child(new St.Label({
                text: subtitle,
                style_class: 'tpu-plan',
            }));
        }
        inner.add_child(side);

        if (provider.status !== 'ok') {
            const errLabel = new St.Label({
                text: `获取失败：${shortError(provider.error)}`,
                style_class: 'tpu-error',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            errLabel.clutter_text.line_wrap = true;
            inner.add_child(errLabel);
            return item;
        }

        const windowsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style_class: 'tpu-card-windows',
        });
        inner.add_child(windowsBox);

        // 固定三个槽位（5小时/周/月）；无数据槽位显示 ∞
        for (const slot of canonicalSlots(provider))
            windowsBox.add_child(this._buildSlotRow(slot));

        return item;
    }

    _buildSlotRow(slot) {
        // 显示与配色一律基于剩余百分比；∞（不限量）按 ok 色、满条处理
        const fillPercent = slot.infinite ? 100 : slot.remaining;
        const cls = slot.infinite ? 'tpu-ok' : thresholdClass(slot.remaining);
        const percentText = slot.infinite ? '∞' : `${slot.remaining}%`;

        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style_class: 'tpu-window',
        });

        // 第一行：槽位标签（左，重置时间跟在标签后）+ 剩余百分比（右）
        const resetText = slot.window ? formatReset(slot.window.resetAt) : '';
        const labelText = resetText
            ? `${slot.label}（${resetText}）`
            : slot.label;
        const head = new St.BoxLayout({x_expand: true, style_class: 'tpu-window-head'});
        head.add_child(new St.Label({
            text: labelText,
            style_class: 'tpu-window-label',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        head.add_child(new St.Label({
            text: percentText,
            style_class: `tpu-percent ${cls}`,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(head);

        // 第二行：绘制式进度条，横向撑满整行，填充比例 = 剩余百分比
        row.add_child(new UsageBar(fillPercent, cls));

        return row;
    }

    destroy() {
        this._destroyed = true;
        this._generation++;

        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
        if (this._rotateTimerId) {
            GLib.Source.remove(this._rotateTimerId);
            this._rotateTimerId = 0;
        }
        if (this._refreshDebounceId) {
            GLib.Source.remove(this._refreshDebounceId);
            this._refreshDebounceId = 0;
        }
        if (this._fileMonitor) {
            if (this._monitorId) {
                this._fileMonitor.disconnect(this._monitorId);
                this._monitorId = 0;
            }
            this._fileMonitor.cancel();
            this._fileMonitor = null;
        }
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._menuOpenId) {
            this.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }
        if (this._intervalId) {
            this._settings.disconnect(this._intervalId);
            this._intervalId = 0;
        }
        if (this._rotateIntervalId) {
            this._settings.disconnect(this._rotateIntervalId);
            this._rotateIntervalId = 0;
        }
        if (this._credsId) {
            this._settings.disconnect(this._credsId);
            this._credsId = 0;
        }

        this._settings = null;

        if (this._service) {
            try {
                this._service.destroy();
            } catch (e) {
                console.error(`token-plan-usage: 销毁服务失败：${shortError(e)}`);
            }
            this._service = null;
        }

        super.destroy();
    }
});

export default class TokenPlanUsageExtension extends Extension {
    enable() {
        this._indicator = new UsageIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._indicator.start();
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
