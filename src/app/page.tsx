"use client";

import Editor from "@monaco-editor/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot, ChevronDown, ChevronRight, Code2, File, FilePlus2, Folder, FolderOpen,
  FolderPlus, GitBranch, Loader2, MessageSquare, PanelLeft, Play, RefreshCw,
  Save, Send, Settings2, ShieldCheck, Sparkles, Terminal, Trash2, X, Check,
  AlertCircle, Files, WandSparkles
} from "lucide-react";

type NodeItem = { name: string; path: string; type: "file" | "directory"; children?: NodeItem[] };
type Edit = { path: string; content: string };

function languageFor(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  const map: Record<string,string> = { php:"php", js:"javascript", jsx:"javascript", ts:"typescript", tsx:"typescript", json:"json", css:"css", scss:"scss", html:"html", md:"markdown", sql:"sql", yml:"yaml", yaml:"yaml", xml:"xml", sh:"shell" };
  return map[ext || ""] || (path.endsWith(".blade.php") ? "html" : "plaintext");
}

function Tree({ nodes, active, onOpen, onRefresh }: { nodes: NodeItem[]; active: string; onOpen: (n:NodeItem)=>void; onRefresh:()=>void }) {
  const [expanded, setExpanded] = useState<Record<string,boolean>>({});
  return <div className="tree">{nodes.map(node => <div key={node.path}>
    <button className={`tree-row ${active===node.path?"selected":""}`} onClick={() => node.type==="directory" ? setExpanded(v=>({...v,[node.path]:!v[node.path]})) : onOpen(node)}>
      {node.type==="directory" ? (expanded[node.path]?<ChevronDown/>:<ChevronRight/>) : <span className="tree-indent"/>}
      {node.type==="directory" ? (expanded[node.path]?<FolderOpen/>:<Folder/>) : <File/>}
      <span>{node.name}</span>
    </button>
    {node.type==="directory" && expanded[node.path] && <div className="tree-children"><Tree nodes={node.children||[]} active={active} onOpen={onOpen} onRefresh={onRefresh}/></div>}
  </div>)}</div>;
}

export default function Home() {
  const [tree,setTree] = useState<NodeItem[]>([]);
  const [root,setRoot] = useState("");
  const [activePath,setActivePath] = useState("");
  const [content,setContent] = useState("");
  const [savedContent,setSavedContent] = useState("");
  const [chat,setChat] = useState<{role:"user"|"assistant";text:string}[]>([
    {role:"assistant",text:"Hi! I'm RavBro, your local AI coding partner. Open a file and tell me what you want to build, fix, or understand."}
  ]);
  const [prompt,setPrompt] = useState("");
  const [loading,setLoading] = useState(false);
  const [status,setStatus] = useState("Connecting to local workspace…");
  const [error,setError] = useState("");
  const [edits,setEdits] = useState<Edit[]>([]);
  const [proposalMessage,setProposalMessage] = useState("");
  const [tab,setTab] = useState<"assistant"|"changes">("assistant");
  const dirty = content !== savedContent;

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/workspace"); const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setTree(d.tree); setRoot(d.root); setStatus("Local workspace connected"); setError("");
    } catch(e) { setStatus("Workspace not configured"); setError(e instanceof Error?e.message:"Connection failed"); }
  },[]);
  useEffect(()=>{refresh()},[refresh]);

  const openFile = async (node:NodeItem) => {
    if (dirty && !confirm("Discard unsaved changes in the current file?")) return;
    try {
      const r=await fetch(`/api/file?path=${encodeURIComponent(node.path)}`); const d=await r.json();
      if(!r.ok) throw new Error(d.error);
      setActivePath(node.path); setContent(d.content); setSavedContent(d.content); setError("");
    } catch(e){setError(e instanceof Error?e.message:"Could not open file");}
  };
  const save = async () => {
    if(!activePath) return;
    try {
      const r=await fetch("/api/file",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({path:activePath,content})});
      const d=await r.json(); if(!r.ok) throw new Error(d.error);
      setSavedContent(content); setStatus("Saved"); setError("");
    } catch(e){setError(e instanceof Error?e.message:"Save failed");}
  };
  const createFile = async () => {
    const p=promptForPath("New file path (relative to workspace):"); if(!p) return;
    try {
      const r=await fetch("/api/file",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({path:p,content:""})});
      const d=await r.json(); if(!r.ok) throw new Error(d.error);
      await refresh(); await openFile({name:p.split("/").pop()||p,path:p,type:"file"});
    }catch(e){setError(e instanceof Error?e.message:"Create failed");}
  };
  const deleteFile = async () => {
    if(!activePath || !confirm(`Delete ${activePath}? A backup will be created first.`)) return;
    try {
      const r=await fetch("/api/file",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({path:activePath})});
      const d=await r.json(); if(!r.ok) throw new Error(d.error);
      setActivePath("");setContent("");setSavedContent("");await refresh();
    }catch(e){setError(e instanceof Error?e.message:"Delete failed");}
  };
  const sendPrompt = async () => {
    if(!prompt.trim()||loading) return;
    const userText=prompt.trim(); setPrompt(""); setChat(v=>[...v,{role:"user",text:userText}]);setLoading(true);setError("");
    try {
      const r=await fetch("/api/ai",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt:userText,activePath,activeContent:content,mode:"agent"})});
      const d=await r.json();if(!r.ok)throw new Error(d.error);
      setChat(v=>[...v,{role:"assistant",text:d.message}]);
      if(d.edits?.length){setEdits(d.edits);setProposalMessage(d.message);setTab("changes");}
    }catch(e){const msg=e instanceof Error?e.message:"AI request failed";setError(msg);setChat(v=>[...v,{role:"assistant",text:`I couldn't complete that request: ${msg}`}]);}
    finally{setLoading(false);}
  };
  const apply = async () => {
    if(!edits.length||!confirm(`Apply ${edits.length} proposed file change(s)? Existing files will be backed up.`))return;
    setLoading(true);
    try {
      const r=await fetch("/api/apply",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({edits})});
      const d=await r.json();if(!r.ok)throw new Error(d.error);
      setEdits([]);await refresh();
      if(activePath){const current=edits.find(e=>e.path===activePath);if(current){setContent(current.content);setSavedContent(current.content);}}
      setChat(v=>[...v,{role:"assistant",text:`Applied ${d.applied} file change(s). Backups are stored in .ravbro-backups.`}]);
      setTab("assistant");
    }catch(e){setError(e instanceof Error?e.message:"Apply failed");}
    finally{setLoading(false);}
  };
  const discard = () => {setEdits([]);setProposalMessage("");setTab("assistant");};
  const preview = useMemo(()=>edits.find(e=>e.path===activePath),[edits,activePath]);

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark">R</div><div><b>RavBro</b><small>AI CODE EDITOR</small></div></div>
      <div className="top-center"><span className="workspace-dot"/><span>{root?root.split(/[\\/]/).filter(Boolean).slice(-2).join("/"):"No workspace"}</span><span className="top-muted">· Local workspace</span></div>
      <div className="top-actions"><span className="connection"><span className="live-dot"/>{status}</span><button className="icon-button" title="Refresh workspace" onClick={refresh}><RefreshCw size={16}/></button></div>
    </header>

    <div className="main-layout">
      <aside className="activitybar">
        <button className="activity active" title="Explorer"><Files/></button>
        <button className="activity" title="Search" onClick={()=>setError("Search panel is planned for a future version.")}><MessageSquare/></button>
        <button className="activity" title="Source control" onClick={()=>setError("Git integration is planned for a future version.")}><GitBranch/></button>
        <div className="activity-spacer"/>
        <button className="activity" title="Settings" onClick={()=>setError("Configure GEMINI_MODEL and GEMINI_API_KEY in .env.local.")}><Settings2/></button>
      </aside>

      <aside className="sidebar">
        <div className="panel-heading"><span>EXPLORER</span><div><button title="New file" onClick={createFile}><FilePlus2 size={15}/></button><button title="Refresh" onClick={refresh}><RefreshCw size={14}/></button></div></div>
        <div className="project-label"><ChevronDown size={13}/><span>{root?root.split(/[\\/]/).filter(Boolean).slice(-1)[0]:"WORKSPACE"}</span></div>
        {tree.length?<Tree nodes={tree} active={activePath} onOpen={openFile} onRefresh={refresh}/>:<div className="empty-tree"><Folder size={24}/><p>Workspace is empty or not configured.</p><small>Set RAVBRO_WORKSPACE in .env.local.</small></div>}
        <div className="sidebar-bottom"><ShieldCheck size={14}/> Files stay on this computer</div>
      </aside>

      <section className="editor-area">
        <div className="tabbar">
          {activePath?<div className="file-tab"><File size={14}/><span>{activePath.split("/").pop()}</span>{dirty&&<i/>}<button onClick={()=>{setActivePath("");setContent("");setSavedContent("");}}><X size={13}/></button></div>:<div className="welcome-tab"><Code2 size={14}/> Welcome</div>}
          <div className="tab-actions"><button onClick={save} disabled={!activePath||!dirty} className="save-button"><Save size={14}/> Save</button><button onClick={deleteFile} disabled={!activePath} title="Delete current file"><Trash2 size={14}/></button></div>
        </div>
        {activePath?<Editor height="100%" theme="vs-dark" language={languageFor(activePath)} value={content} onChange={v=>setContent(v||"")} options={{fontSize:13,minimap:{enabled:false},automaticLayout:true,wordWrap:"on",scrollBeyondLastLine:false,padding:{top:16},fontFamily:"'Cascadia Code', Consolas, monospace"}}/>:
          <div className="welcome-screen"><div className="welcome-logo"><Code2 size={34}/></div><h1>Welcome to <span>RavBro</span></h1><p>Your local workspace, powered by Gemini AI.</p><div className="welcome-grid"><div><FilePlus2/><b>Create a file</b><small>Start with a new source file</small><button onClick={createFile}>New File</button></div><div><Sparkles/><b>Ask RavBro AI</b><small>Describe a feature or bug</small><button onClick={()=>document.getElementById("ai-prompt")?.focus()}>Open AI Assistant</button></div></div><div className="hint">Tip: choose a file from Explorer, then ask RavBro to explain, refactor, or fix it.</div></div>}
        </section>

        <aside className="ai-panel">
          <div className="ai-header"><div className="ai-title"><div className="ai-icon"><Bot size={17}/></div><div><b>RavBro AI</b><small>GEMINI AGENT</small></div></div><span className="model-tag">AI</span></div>
          <div className="ai-tabs"><button className={tab==="assistant"?"chosen":""} onClick={()=>setTab("assistant")}><MessageSquare size={13}/> Assistant</button><button className={tab==="changes"?"chosen":""} onClick={()=>setTab("changes")}>Changes {edits.length>0&&<span className="count">{edits.length}</span>}</button></div>
          {tab==="assistant"?<>
            <div className="chat-messages">{chat.map((m,i)=><div key={i} className={`message ${m.role}`}><div className="message-avatar">{m.role==="assistant"?<Sparkles size={13}/>:<span>Y</span>}</div><div className="message-body"><small>{m.role==="assistant"?"RavBro":"YOU"}</small><p>{m.text}</p></div></div>)}{loading&&<div className="thinking"><Loader2 className="spin" size={15}/> RavBro is thinking…</div>}</div>
            <div className="prompt-area"><div className="prompt-tools"><span><WandSparkles size={13}/> Agent mode</span><span>{activePath?activePath.split("/").pop():"Workspace context"}</span></div><textarea id="ai-prompt" value={prompt} onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();sendPrompt();}}} placeholder="Ask RavBro to build, edit, or fix code…" rows={4}/><div className="prompt-footer"><small>Enter to send · Shift+Enter for newline</small><button className="send-button" disabled={!prompt.trim()||loading} onClick={sendPrompt}>{loading?<Loader2 className="spin" size={15}/>:<Send size={15}/>}</button></div></div>
          </>:<div className="changes-panel"><div className="changes-heading"><b>Proposed changes</b><span>{edits.length} file(s)</span></div>{proposalMessage&&<p className="proposal-note">{proposalMessage}</p>}{edits.length? <>{edits.map((edit,i)=><div className="change-item" key={edit.path}><div><File size={14}/><b>{edit.path}</b></div><small>{edit.content.split("\n").length} lines · full-file replacement</small><button onClick={()=>{setActivePath(edit.path);setContent(edit.content);setSavedContent("");setTab("assistant");}}>Preview in editor</button></div>)}<div className="change-actions"><button className="discard-button" onClick={discard}>Discard</button><button className="apply-button" onClick={apply} disabled={loading}><Check size={14}/> Apply changes</button></div></>:<div className="no-changes"><Check size={22}/><b>No pending changes</b><small>Ask RavBro to edit files. Review proposals here before applying.</small></div>}</div>}
          {error&&<div className="error-box"><AlertCircle size={14}/><span>{error}</span><button onClick={()=>setError("")}><X size={13}/></button></div>}
          <div className="ai-footer"><span><span className="live-dot"/> Local agent ready</span><span>Gemini API</span></div>
        </aside>
      </section>
    </div>
    <footer className="statusbar"><div><GitBranch size={12}/> local <span>·</span><span>{activePath||"No file selected"}</span></div><div><span>{dirty?"● Unsaved changes":"✓ Saved"}</span><span>UTF-8</span><span>RavBro v1.0</span></div></footer>
  </main>;
}

function promptForPath(label:string) { return window.prompt(label); }
