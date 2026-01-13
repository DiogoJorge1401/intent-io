# Intenção Antes da Navegação

Extensão do Chrome (Manifest V3) feita para quebrar navegação automática.

Em vez de tentar “bloquear sites”, ela cria fricção deliberada: toda nova aba começa pedindo intenção + tempo. O objetivo é tornar o impulso visível, custoso e registrável — sem gamificação, sem moralismo.

<img width="1600" height="1000" alt="image" src="https://github.com/user-attachments/assets/ba4c9ff0-29ce-4838-a654-982c1a3b5963" />
<img width="1600" height="1000" alt="image" src="https://github.com/user-attachments/assets/3f2201c4-16ae-460d-9123-e9129041d7a3" />

## Instalar (modo desenvolvedor)

1. Abra `chrome://extensions`
2. Ative **Modo do desenvolvedor**
3. Clique em **Carregar sem compactação**
4. Selecione esta pasta

## Como usar

### Fluxo principal (nova aba)

1. Abra uma nova aba (`Ctrl+T`).
2. Espere a **pausa intencional** (delay) terminar.
3. Escreva sua intenção.
4. Se a intenção for **vaga** (até 2 palavras), um campo extra aparece e fica **obrigatório** (“o que você quer obter?”).
5. Selecione a duração (5/10/25 min) e a consequência.
6. Clique em **Liberar navegação**.

### Retomar sessão

Se você já tem sessões em andamento, a própria nova aba mostra uma lista de “Sessões em andamento” com um botão **retomar**, que leva você de volta para a aba daquela sessão (e fecha a new tab atual).

### Mini dashboard (ícone da extensão)

Ao clicar no ícone da extensão, abre um popup com:

- Sessões em andamento (com botão **retomar**)
- Resumo de **Hoje** ou **7 dias** (tempo total + quantidade de sessões)
- Top 3 domínios por tempo

## Funcionalidades

### Fricção e intenção

- Substitui a nova aba (`chrome_url_overrides`) por uma tela que exige intenção explícita.
- Delay inicial proposital para interromper o piloto automático.
- Intenção com validação simples de vagueza: **até 2 palavras ⇒ pede clareza**.

### Presets e recentes

- “Ações rápidas” (presets) e “Recentes” (atalhos) para reduzir atrito quando você já sabe o que quer.
- Presets preenchem a intenção rapidamente; se ficar vago, o campo “seja específico” entra em ação.

### Sessão por aba + timer

- Cada aba liberada vira uma sessão com `startedAt`/`endsAt`.
- Timer via `chrome.alarms`.

### Consequência ao fim do tempo

- `close`: fecha a aba.
- `overlay`: injeta um overlay discreto (`overlay.js`).
- Extensão de tempo no overlay exige **justificativa obrigatória** e registra a extensão.

### Rastro (log local)

- Registra logs por dia em `chrome.storage.local`.
- Tela “Rastro” na new tab com visão **Hoje** e **7 dias**.
- Agregações: tempo total, top domínios, top intenções, e por dia.
- Lista escalável (scroll), com filtro, paginação (“mostrar mais”) e itens expansíveis.

### Compatibilidade com login/OAuth

- O bloqueio acontece apenas em abas “gerenciadas” (originadas da nossa new tab / Ctrl+T).
- Abas abertas por páginas (ex.: popups/abas de login de terceiros) não são interceptadas.

## Privacidade

- Tudo fica local (`chrome.storage.local`).
- Não há envio de dados para servidores.

## Estrutura do projeto

- `manifest.json`: MV3, permissões, override da new tab e popup.
- `background.js`: estado de sessões, timers, enforcement e persistência de logs.
- `newtab.html` / `newtab.js` / `newtab.css`: UI principal (intenção + rastro).
- `overlay.js`: overlay discreto ao expirar o tempo.
- `popup.html` / `popup.js` / `popup.css`: mini dashboard no ícone.

## Desenvolvimento

- Recarregue a extensão em `chrome://extensions` após alterações.
- Se algo “não atualizar”, feche o popup e abra de novo (popup não é persistente).

## Ideias futuras (opcional)

- Exportar logs (JSON/CSV) localmente.
- Configurar presets/tempos pelo usuário.
- Estatísticas mais ricas no popup (top intenções, tendência por dia).
