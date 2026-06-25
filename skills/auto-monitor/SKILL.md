---
name: auto-monitor
description: 主动监控系统状态。定期检查服务器健康，主动汇报，无需等待指令。
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `worker_status.consecutive_failures > 2` — worker gagal consecutive
- `worker_status.last_heartbeat < NOW() - INTERVAL 5 MINUTE` — worker tidak heartbeat
- `cns_alerts.alert_level = 'CRITICAL'` — ada alert critical
- `heartbeat_state.status != 'alive'` — heartbeat mati
- `ads_snapshots.created_at < NOW() - INTERVAL 24 HOUR` — data ads tidak fresh (>24h)
- `ads_snapshots.data_is_stale = 1` — ads snapshot ditandai stale

## Trigger Manual

Dipanggil saat user meminta:
- "[perintah spesifik 1]"
- "[perintah spesifik 2]"

## Output Wajib

Setiap eksekusi harus menghasilkan:
- [ ] Bukti nyata dari platform (resource ID, log line)
- [ ] Update ke tabel yang sesuai di DB
- [ ] Notifikasi Telegram kalau ada perubahan signifikan
- [ ] Update memory dengan hasil

## Definisi Berhasil

Bukan "selesai" kalau belum ada:
- Output nyata dari API atau script
- Data tersimpan di DB yang bisa diverifikasi
- Log yang bisa dibaca ulang

## Definisi Gagal

Anggap gagal dan eskalasi kalau:
- Exit code != 0
- Tidak ada resource ID dari response API
- Data tidak muncul di DB setelah 60 detik

# Auto Monitor

主动监控系统，主动发现问题。

## 能力轮廓

- **输入**：系统状态
- **输出**：健康报告 + 异常告警
- **核心**：主动检查 → 及时汇报

## 工作流

```
1. 定期检查（每 N 分钟）
2. 检查项：
   - 磁盘使用率
   - 内存使用率
   - CPU 负载
   - 网络状态
   - 进程状态
3. 异常判断
   - 超过阈值？→ 主动告警
4. 汇报
   - 正常：简洁汇报
   - 异常：详细说明 + 建议
```

## 告警阈值

- 磁盘 > 80%
- 内存 > 85%
- CPU Load > 核数 × 0.8

## 主动性

- 不等用户问"服务器怎么样"
- 发现问题主动说
- 可以自动修复的立刻处理
