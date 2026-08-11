# Security Policy

## Supported version

安全修复以 `main` 分支最新版本为准。

## Reporting a vulnerability

请不要在公开 Issue 中披露可直接利用的漏洞、密钥或个人数据。请通过 GitHub 仓库的 Security 页面使用 “Report a vulnerability” 私下报告；如果该入口尚未启用，可先创建不含敏感细节的 Issue，请维护者提供私密沟通方式。

报告中请包含受影响组件、复现条件、潜在影响和建议修复方式。维护者会尽快确认并给出后续安排。

## Known upstream dependency findings

截至 2026-08-11，`npm audit` 对微信官方当前稳定版 `wx-server-sdk@4.0.2` 的传递依赖报告 1 个 moderate 和 5 个 high finding，主要来自 `@cloudbase/node-sdk` 所固定的旧版 `axios` 与 `@cloudbase/database` 的 `lodash.set` / `lodash.unset`。

验证过的自动修复建议会把 SDK 降到 `2.5.3`，并扩大为 16 个漏洞（含 3 个 critical），因此本仓库暂不采用该降级。部署者应限制云函数输入和权限、避免把不可信输入直接用于任意外部请求，并在微信官方 SDK 发布修复后及时升级和重新运行测试。
