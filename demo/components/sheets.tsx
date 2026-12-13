import { Signal } from '../../src/signal';
import { alertBox, confirmBox, Sheet, Tabs } from '../../src/smoke-ui/components';

const open = new Signal(false);
const tab = new Signal('view');
const answer = <span id="answer" /> as HTMLElement;

document.getElementById('app')!.append(
    <button id="open-sheet" onClick={() => open.set(true)}>Settings…</button>,
    <button id="confirm" onClick={async () => { answer.textContent = String(await confirmBox('Empty the trash?', '3 documents go for good.', 'Empty', 'Cancel', true)); }}>Confirm…</button>,
    <button id="alert" onClick={async () => { await alertBox('Saved', 'Everything is kept in this browser.'); answer.textContent = 'alerted'; }}>Alert…</button>,
    answer,
    <Sheet title="Settings" open={open}>
        <Tabs selected={tab} pages={[
            { id: 'view', label: 'View', content: <div className="page-view">The view's settings<br /><button>Frame</button></div> },
            { id: 'interface', label: 'Interface', content: <div className="page-interface">The panels<br /><button>Reset UI</button></div> },
            { id: 'about', label: 'About', content: <div className="page-about">About this demo</div> },
        ]} />
    </Sheet>,
);
