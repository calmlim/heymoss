use super::*;

pub(super) const WIN_UIA_SCRIPT: &str = r#"$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Web.Extensions
$code=@'
using System;using System.Collections.Generic;using System.Diagnostics;using System.Runtime.InteropServices;using System.Text;using System.Threading;using System.Web.Script.Serialization;using System.Windows;using System.Windows.Automation;
public static class HMWinUia{
[DllImport("user32.dll")]public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();
static void Dpi(){try{if(SetProcessDpiAwarenessContext((IntPtr)(-4)))return;}catch{}try{SetProcessDPIAware();}catch{}}
static string Role(ControlType c){
if(c==null)return "";
if(c==ControlType.Button)return "Button";if(c==ControlType.Hyperlink)return "Link";if(c==ControlType.Edit)return "Edit";
if(c==ControlType.CheckBox)return "CheckBox";if(c==ControlType.RadioButton)return "RadioButton";if(c==ControlType.ComboBox)return "ComboBox";
if(c==ControlType.MenuItem)return "MenuItem";if(c==ControlType.TabItem)return "Tab";if(c==ControlType.ListItem)return "ListItem";
if(c==ControlType.TreeItem)return "TreeItem";if(c==ControlType.Slider)return "Slider";if(c==ControlType.SplitButton)return "SplitButton";
if(c==ControlType.DataItem)return "Cell";if(c==ControlType.HeaderItem)return "Header";if(c==ControlType.Text)return "Text";
if(c==ControlType.Document)return "Document";return "";}
static bool Leaf(ControlType c){return c==ControlType.Text||c==ControlType.Image||c==ControlType.Separator||c==ControlType.ScrollBar||c==ControlType.Thumb;}
static string Clean(string s,int max){
if(string.IsNullOrWhiteSpace(s))return "";
var sb=new StringBuilder(Math.Min(s.Length,max+4));bool sp=false;
for(int i=0;i<s.Length&&sb.Length<max;i++){char c=s[i];if(c=='\uFFFC'||c=='\u200B'||c=='\uFEFF')continue;
if(char.IsWhiteSpace(c)){if(!sp&&sb.Length>0){sb.Append(' ');sp=true;}}else if(!char.IsControl(c)){sb.Append(c);sp=false;}}
return sb.ToString().Trim();}
public static string Run(long hw,int ox,int oy,int dw,int dh,int md){
Dpi();var ser=new JavaScriptSerializer{MaxJsonLength=2097152};var lk=new object();
var nodes=new List<Dictionary<string,object>>();var ex=new StringBuilder();var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
if(hw==0||dw<=0||dh<=0)return ser.Serialize(new Dictionary<string,object>{{"nodes",nodes},{"webTextExcerpt",""}});
var t=new Thread(()=>{try{
var root=AutomationElement.FromHandle(new IntPtr(hw));if(root==null)return;
var sw=Stopwatch.StartNew();var w=TreeWalker.ControlViewWalker;
Action<AutomationElement,int,bool> rec=(el,cap,addEx)=>{
var inf=el.Current;var ct=inf.ControlType;var r=Role(ct);if(r==""||r=="Document")return;
string lb=Clean(inf.Name,120);
if(lb==""&&(ct==ControlType.Edit||ct==ControlType.ComboBox)){
if(inf.IsPassword)lb="[PasswordField]";else{try{object vp;if(el.TryGetCurrentPattern(ValuePattern.Pattern,out vp)){var v=vp as ValuePattern;if(v!=null)lb=Clean(v.Current.Value,120);}}catch{}}}
if(lb=="")lb=Clean(inf.HelpText,120);if(lb=="")return;
var rc=inf.BoundingRectangle;
lock(lk){
if(addEx&&(r=="Text"||r=="Link"||r=="Header")&&ex.Length<4200&&seen.Add(lb)){if(ex.Length>0)ex.Append('\n');ex.Append(lb);}
if(nodes.Count<cap&&!rc.IsEmpty&&!double.IsInfinity(rc.Width)&&!double.IsInfinity(rc.Height)&&rc.Width>=2&&rc.Height>=2){
double nx=(rc.Left+rc.Width*0.5-ox)/(double)dw,ny=(rc.Top+rc.Height*0.5-oy)/(double)dh;
if(nx>=-0.02&&nx<=1.02&&ny>=-0.02&&ny<=1.02)nodes.Add(new Dictionary<string,object>{{"role",r},{"label",lb},{"nx",Math.Round(Math.Max(0,Math.Min(1,nx)),4)},{"ny",Math.Round(Math.Max(0,Math.Min(1,ny)),4)}});}}};
var q=new Queue<Tuple<AutomationElement,int>>();var docs=new List<AutomationElement>();q.Enqueue(Tuple.Create(root,0));int vis=0;
while(q.Count>0&&vis<360&&sw.ElapsedMilliseconds<650){
int nc;lock(lk){nc=nodes.Count;}if(nc>=120)break;
var cur=q.Dequeue();var el=cur.Item1;int dp=cur.Item2;vis++;
try{var inf=el.Current;if(inf.IsOffscreen)continue;var ct=inf.ControlType;
if(ct==ControlType.Document){if(docs.Count<2)docs.Add(el);continue;}
rec(el,docs.Count>0?55:120,false);
if(dp<md&&!Leaf(ct)&&vis<360){var ch=w.GetFirstChild(el);int sc=0;while(ch!=null&&sc<48&&sw.ElapsedMilliseconds<650){q.Enqueue(Tuple.Create(ch,dp+1));ch=w.GetNextSibling(ch);sc++;}}
}catch{}}
int dv=0;
foreach(var dr in docs){if(sw.ElapsedMilliseconds>=1800)break;var st=new Stack<Tuple<AutomationElement,int>>();
try{var dn=Clean(dr.Current.Name,160);if(dn!=""){lock(lk){if(seen.Add(dn))ex.Append(dn);}}
var ks=new List<AutomationElement>();var c=w.GetFirstChild(dr);while(c!=null&&ks.Count<48&&sw.ElapsedMilliseconds<1800){ks.Add(c);c=w.GetNextSibling(c);}
for(int i=ks.Count-1;i>=0;i--)st.Push(Tuple.Create(ks[i],1));}catch{continue;}
while(st.Count>0&&dv<420&&sw.ElapsedMilliseconds<1800){
int nc,el2;lock(lk){nc=nodes.Count;el2=ex.Length;}if(nc>=120&&el2>=4200)break;
var cur=st.Pop();var el=cur.Item1;int dp=cur.Item2;dv++;
try{var inf=el.Current;if(inf.IsOffscreen)continue;var ct=inf.ControlType;rec(el,120,true);
if(dp<md+4&&!Leaf(ct)&&dv<420){var ks=new List<AutomationElement>();var c=w.GetFirstChild(el);while(c!=null&&ks.Count<32&&sw.ElapsedMilliseconds<1800){ks.Add(c);c=w.GetNextSibling(c);}
for(int i=ks.Count-1;i>=0;i--)st.Push(Tuple.Create(ks[i],dp+1));}}catch{}}}
}catch{}});
t.IsBackground=true;t.Start();t.Join(2200);
lock(lk){return ser.Serialize(new Dictionary<string,object>{{"nodes",new List<Dictionary<string,object>>(nodes)},{"webTextExcerpt",ex.ToString()}});}}
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies @('UIAutomationClient','UIAutomationTypes','WindowsBase','System.Web.Extensions')
[Console]::Out.Write([HMWinUia]::Run([long]$env:HEYMOSS_UIA_HWND,[int]$env:HEYMOSS_UIA_OX,[int]$env:HEYMOSS_UIA_OY,[int]$env:HEYMOSS_UIA_DW,[int]$env:HEYMOSS_UIA_DH,[int]$env:HEYMOSS_UIA_DEPTH))
"#;

impl AccessibilityProvider for WindowsPlatform {
    fn get_window_ui_tree(
        &self,
        target: &ExternalWindowRef,
        max_depth: u8,
    ) -> PlatformResult<UiTreeSnapshot> {
        let display_id = self.resolve_display_for_target(Some(target));
        let disp = win32_resolve_display_geom(&display_id);

        let mut search = FocusSearchState {
            target_pid: target.pid,
            target_name_lower: target.app_name.trim().to_lowercase(),
            found: std::ptr::null_mut(),
        };
        unsafe {
            native_win32::EnumWindows(
                find_focus_hwnd_cb,
                (&mut search as *mut FocusSearchState) as native_win32::Lparam,
            );
        }
        let mut hwnd = search.found;
        if hwnd.is_null() {
            let fg = unsafe { native_win32::GetForegroundWindow() };
            let fg_pid = native_win32::window_pid(fg);
            if !fg.is_null() && fg_pid != std::process::id() {
                hwnd = fg;
            }
        }
        if hwnd.is_null() {
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id,
            });
        }

        let hwnd_num = hwnd as usize as i64;
        let depth_cap = max_depth.clamp(1, 16);
        let encoded = encode_powershell_utf16le_base64(WIN_UIA_SCRIPT);
        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-InputFormat",
                "None",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .env("HEYMOSS_UIA_HWND", hwnd_num.to_string())
            .env("HEYMOSS_UIA_OX", disp.phys_x.to_string())
            .env("HEYMOSS_UIA_OY", disp.phys_y.to_string())
            .env("HEYMOSS_UIA_DW", disp.phys_w.max(1).to_string())
            .env("HEYMOSS_UIA_DH", disp.phys_h.max(1).to_string())
            .env("HEYMOSS_UIA_DEPTH", depth_cap.to_string())
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        let Ok(out) = out else {
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id,
            });
        };

        if !out.status.success() {
            tracing::warn!(
                "Windows UI Automation inspection failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            );
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id,
            });
        }

        let stdout = String::from_utf8_lossy(&out.stdout);
        match parse_win_uia_payload(&stdout, target.app_name.clone(), display_id.clone()) {
            Ok(snap) => Ok(snap),
            Err(err) => {
                tracing::warn!("Windows UIA payload parse error: {err}");
                Ok(UiTreeSnapshot {
                    target_app: target.app_name.clone(),
                    nodes: Vec::new(),
                    web_text_excerpt: String::new(),
                    display_id,
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uia_encoded_command_stays_well_under_windows_cmdline_limit() {
        let encoded = encode_powershell_utf16le_base64(WIN_UIA_SCRIPT);
        assert!(
            encoded.len() < 24_000,
            "EncodedCommand length {} is too close to Windows 32,767 char limit",
            encoded.len()
        );
    }
}
