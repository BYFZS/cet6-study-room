import {tutorAccess} from './sync-client.mjs?v=24';
import {syncRequest} from './sync-transport.mjs';

export function wordQuestionContext(card, word) {
  const selected = card.options?.find(option => option.word === card.userAnswer);
  const answer = card.userAnswer === '∅' ? '不会' :
    selected ? selected.word + ' · ' + (selected.meaning || selected.label) : card.userAnswer;
  return {
    单词: word.word,
    词义: word.meaning,
    词性: word.pos,
    例句: word.example,
    翻译: word.translation,
    搭配: word.collocation,
    我的答案: answer,
    判定: card.easy ? '用户标记为简单' : card.guessed ? (card.correct ? '猜对，稍后重测' : '猜错') : card.status === 'pending' ? '待核对' : card.correct ? '正确' :
      card.relatedAnswer ? '答案符合中文提示，继续练习目标词拼写' : '错误'
  };
}

function enableQuestionDrag(dialog, title) {
  const inset = 12;
  let drag;
  let position;

  function place(x, y) {
    const {width, height} = dialog.getBoundingClientRect();
    const viewport = document.documentElement;
    position = {
      x: Math.max(inset, Math.min(x, viewport.clientWidth - width - inset)),
      y: Math.max(inset, Math.min(y, viewport.clientHeight - height - inset))
    };
    dialog.style.left = position.x + 'px';
    dialog.style.top = position.y + 'px';
    dialog.dataset.positioned = '';
  }

  title.addEventListener('pointerdown', event => {
    if (!dialog.open || event.button !== 0 || event.pointerType === 'touch' || drag) return;
    const {left, top} = dialog.getBoundingClientRect();
    drag = {id:event.pointerId, x:event.clientX - left, y:event.clientY - top};
    event.preventDefault();
  });
  window.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      drag = undefined;
      return;
    }
    place(event.clientX - drag.x, event.clientY - drag.y);
  });
  function stopDrag(event) {
    if (drag?.id === event.pointerId) drag = undefined;
  }
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
  window.addEventListener('blur', () => { drag = undefined; });

  const keepOnScreen = () => {
    if (dialog.open && position) place(position.x, position.y);
  };
  window.addEventListener('resize', keepOnScreen);
  new ResizeObserver(keepOnScreen).observe(dialog);
  dialog.addEventListener('close', () => {
    drag = position = undefined;
    delete dialog.dataset.positioned;
    dialog.style.removeProperty('left');
    dialog.style.removeProperty('top');
  });
}

export function initWordQuestions($) {
  const dialog = $('wordQuestionDialog');
  enableQuestionDrag(dialog, $('wordQuestionTitle'));
  const pair = $('wordQuestionPair');
  const form = $('wordQuestionForm');
  const prompt = $('wordQuestionPrompt');
  const send = $('wordQuestionSend');
  const status = $('wordQuestionStatus');
  const chat = $('wordQuestionChat');
  let context;
  let cardId;
  let turns = [];
  let request;

  function addMessage(label, content) {
    const entry = document.createElement('div');
    const name = document.createElement('b');
    const body = document.createElement('p');
    name.textContent = label;
    body.textContent = content;
    entry.append(name, body);
    chat.append(entry);
  }

  pair.onclick = () => {
    dialog.close();
    const previous = $('previousWordDialog');
    if (previous.open) previous.close();
    $('showSync').click();
  };

  prompt.enterKeyHint = 'send';
  prompt.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
        event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    event.preventDefault();
    if (!event.repeat && !send.disabled) form.requestSubmit(send);
  });

  form.onsubmit = async event => {
    event.preventDefault();
    if (request) return;
    const question = prompt.value.trim();
    if (!question) {
      status.textContent = '先写下你的问题。';
      prompt.focus();
      return;
    }
    status.textContent = '正在回答…';
    const pending = new AbortController();
    request = pending;
    const timer = setTimeout(() => pending.abort(), 45000);
    send.disabled = prompt.disabled = true;

    try {
      const access = await tutorAccess();
      if (request !== pending) return;
      if (!access) {
        pair.hidden = false;
        status.textContent = '请先登录同步账号，即可使用豆包助教。';
        return;
      }
      pair.hidden = true;
      const {status:code,data} = await syncRequest(access.path,{
        method:'POST',token:access.token,signal:pending.signal,timeout:44000,
        body:{context,question,history:turns.slice(-6)}
      });
      if (request !== pending) return;
      if (code === 401 || code === 403) {
        pair.hidden = false;
        status.textContent = '同步身份无法验证，请检查同步账号。';
      } else if (code === 402 || code === 429) {
        status.textContent = data?.error === 'daily-limit' ? '今天的助教提问额度已用完，明天可以继续。' : '豆包试用额度已用完或暂时限流，请稍后再试。';
      } else if(data?.error==='model-config'){
        status.textContent='豆包助教的方舟权限或模型配置有误，暂时无法回答。';
      } else if(data?.error==='model-timeout'){
        status.textContent='豆包响应超时，请稍后重试。';
      } else {
        const reply = data?.reply;
        if (code !== 200 || data?.error || typeof reply !== 'string' || !reply.trim()) {
          status.textContent = '豆包暂时没有返回答案，可以稍后再试。';
          return;
        }
        turns.push({role:'user', content:question}, {role:'assistant', content:reply});
        addMessage('你', question);
        addMessage('豆包助教', reply);
        chat.scrollTop = chat.scrollHeight;
        prompt.value = '';
        status.textContent = '';
      }
    } catch {
      if (request === pending) {
        status.textContent = pending.signal.aborted ? '回答超时，可以重试。' : '暂时无法连接豆包助教，请检查网络后重试。';
      }
    } finally {
      clearTimeout(timer);
      if (request === pending) {
        request = null;
        send.disabled = prompt.disabled = false;
      }
    }
  };

  dialog.addEventListener('close', () => {
    request?.abort();
    request = null;
    send.disabled = prompt.disabled = false;
    status.textContent = '';
  });

  return (card, word) => {
    const id = JSON.stringify([card.word,card.round,card.timing?.answeredAt,card.userAnswer,card.status,card.guessed]);
    if (id !== cardId) {
      cardId = id;
      turns = [];
      chat.replaceChildren();
      prompt.value = '';
    }
    context = wordQuestionContext(card, word);
    $('wordQuestionWord').textContent = word.word+' · '+word.meaning;
    pair.hidden = true;
    dialog.showModal();
    prompt.focus();
  };
}
