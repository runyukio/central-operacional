# Captura de Horas da estação Windows

A estação envia presença e ociosidade para `/api/realtime-hours/agent-snapshot`. O agente envia amostras de presença em lotes a cada 10 minutos. Cada amostra mantém seu horário e sinal de bloqueio, sem nome de aplicativo nem título da janela. A versão atual desliga a coleta de domínios, a criação de intervalos de atividade e o envio da fila de Atividades, inclusive com configurações antigas.

## Instalação de um clique

Arquivos na mesma pasta:

```text
Instalar.vbs
instalar-silencioso.bat
install-one-click.ps1
install-workstation-task.ps1
RealtimeHoursAgent.ps1
setup.json
uninstall-workstation-task.ps1
```

1. Copie `setup.example.json` para `setup.json`.
2. Preencha `cloudToken` com o valor de `REALTIME_HOURS_AGENT_TOKEN` da Central.
3. Clique duas vezes em `Instalar.vbs`.
4. Aceite somente a confirmação administrativa do Windows.

Depois disso, a instalação e a execução ficam sem console visível. Por padrão, `setup.json` é removido após a instalação para não deixar o token em texto claro no pacote.

Configuração recomendada:

```json
{
  "cloudUrl": "https://eastriverbrasil.com",
  "cloudToken": "SUBSTITUIR_PELO_TOKEN_DO_AGENT",
  "wbLogin": "",
  "employeeId": "",
  "heartbeatSeconds": 120,
  "activeThresholdSeconds": 300,
  "activityEnabled": false,
  "captureDomains": false,
  "activitySampleSeconds": 5,
  "activityUploadSeconds": 60,
  "activityMaxSegmentSeconds": 3600,
  "identitySource": "windows_user",
  "identityConfidence": "MEDIUM",
  "removeSetupAfterInstall": true
}
```

## Instalação e arquivos locais

```text
C:\ProgramData\CentralOperacional\RealtimeHoursAgent
```

- `config.json`: configuração com token protegido por DPAPI da máquina;
- `queue\`: fila de presença;
- `queue\activity\`: fila de atividade;
- `failed\`: quarentena de payloads recusados;
- `logs\agent.log`: log técnico;
- `logs\installation.log`: log da instalação.

Tarefa criada:

```text
Central Operacional - Realtime Hours Agent
```

## Teste técnico

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\ProgramData\CentralOperacional\RealtimeHoursAgent\RealtimeHoursAgent.ps1" -Mode Once
Get-Content "C:\ProgramData\CentralOperacional\RealtimeHoursAgent\logs\agent.log" -Tail 100
Get-ScheduledTask -TaskName "Central Operacional - Realtime Hours Agent"
```

## Desinstalação

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-workstation-task.ps1
powershell -ExecutionPolicy Bypass -File .\uninstall-workstation-task.ps1 -RemoveData
```

## Rollout recomendado

1. Comunicar formalmente a política de monitoramento.
2. Rotacionar tokens antigos expostos em documentos ou pacotes.
3. Aplicar a migração e publicar a Central.
4. Instalar em uma máquina piloto.
5. Validar presença, domínio, ociosidade, bloqueio e fila offline.
6. Ampliar para 5 a 10 máquinas.
7. Expandir em lotes após validação operacional, técnica e jurídica.
