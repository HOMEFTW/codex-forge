using System;using System.IO;using System.IO.Compression;using System.Collections.Generic;using System.Threading;using System.Net;using System.Net.Http;using System.Net.Http.Headers;using System.Text;using System.Threading.Tasks;
internal static class BootstrapTests {
 static int passed;
 sealed class FixtureHTTP:HttpMessageHandler { internal Func<HttpRequestMessage,HttpResponseMessage> Response; protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token){token.ThrowIfCancellationRequested();return Task.FromResult(Response(request));} }
 static void Check(bool value,string name){if(!value)throw new Exception(name);passed++;}
 static void Reject(Action action){try{action();}catch(InvalidDataException){return;}throw new Exception("Expected invalid data");}
 static void Put(ZipArchive zip,string name,string text){using(var writer=new StreamWriter(zip.CreateEntry(name).Open()))writer.Write(text);}
 static void Package(string file,Dictionary<string,object> adapter,string extra,string version){using(var zip=ZipFile.Open(file,ZipArchiveMode.Create)){Put(zip,"AppxManifest.xml","<Package><Identity Name=\"OpenAI.Codex\" Version=\""+version+"\" ProcessorArchitecture=\"x64\" Publisher=\""+adapter["publisher"]+"\" /></Package>");Put(zip,"app/ChatGPT.exe","fixture");Put(zip,extra,"fixture component");}}
 static string Hash(byte[] bytes,string directory){string file=Path.Combine(directory,"hash");File.WriteAllBytes(file,bytes);return BootstrapCore.Hash(file);}
 static async Task BootstrapDownloads(string root) {
  byte[] good=Encoding.UTF8.GetBytes("abcdefghij"),bad=Encoding.UTF8.GetBytes("XXXXXXXXXX");
  var adapter=new Dictionary<string,object>{{"packageBytes",10L},{"packageSHA256",Hash(good,root)},{"downloadUrl","https://fixture.invalid/client.msix"}};
  string file=Path.Combine(root,"bootstrap.msix");int calls=0;
  var handler=new FixtureHTTP{Response=request=>{calls++;Check(request.Headers.Range==null,"corrupt partial restarts without Range");return new HttpResponseMessage(HttpStatusCode.OK){Content=new ByteArrayContent(good)};}};
  File.WriteAllBytes(file+".partial",bad);
  using(var client=new HttpClient(handler))await BootstrapCore.Download(client,adapter,file,(s,p)=>{},CancellationToken.None);
  Check(calls==1&&BootstrapCore.Hash(file)==(string)adapter["packageSHA256"],"bootstrap replaces completed corrupt partial");
  File.Delete(file);calls=0;
  handler=new FixtureHTTP{Response=request=>{calls++;return new HttpResponseMessage(HttpStatusCode.OK){Content=new ByteArrayContent(calls==1?bad:good)};}};
  using(var client=new HttpClient(handler))await BootstrapCore.Download(client,adapter,file,(s,p)=>{},CancellationToken.None);
  Check(calls==2&&BootstrapCore.Hash(file)==(string)adapter["packageSHA256"],"bootstrap second attempt downloads after hash failure");
  File.Delete(file);File.WriteAllText(file+".partial","abcde");calls=0;
  handler=new FixtureHTTP{Response=request=>{calls++;Check(System.Linq.Enumerable.First(request.Headers.Range.Ranges).From==5,"bootstrap retains resume offset");var response=new HttpResponseMessage(HttpStatusCode.PartialContent){Content=new ByteArrayContent(Encoding.UTF8.GetBytes("fghij"))};response.Content.Headers.ContentRange=new ContentRangeHeaderValue(5,9,10);return response;}};
  using(var client=new HttpClient(handler))await BootstrapCore.Download(client,adapter,file,(s,p)=>{},CancellationToken.None);
  Check(calls==1&&BootstrapCore.Hash(file)==(string)adapter["packageSHA256"],"bootstrap valid partial resumes");
  File.Delete(file);File.WriteAllBytes(file+".partial",good);calls=0;
  using(var client=new HttpClient(new FixtureHTTP{Response=request=>{calls++;throw new Exception("unexpected network");}}))await BootstrapCore.Download(client,adapter,file,(s,p)=>{},CancellationToken.None);
  Check(calls==0&&File.Exists(file),"bootstrap verified complete partial needs no download");
 }
 static int Main(string[] args){try{
  string root=args[0];BootstrapDownloads(root).GetAwaiter().GetResult();using(var lease=BootstrapCore.AcquireMaintenanceLock(root))Reject(()=>BootstrapCore.AcquireMaintenanceLock(root));string lockPath=Path.Combine(root,".forge-maintenance.lock");Directory.CreateDirectory(lockPath);File.WriteAllText(Path.Combine(lockPath,"owner.txt"),"2147483647\nstale\n");using(var lease=BootstrapCore.AcquireMaintenanceLock(root))Check(true,"bootstrap clears an abandoned maintenance lock");Check(!Directory.Exists(lockPath),"bootstrap releases the maintenance lock");var token=CancellationToken.None;var adapter=BootstrapCore.Read(args[1]);BootstrapCore.ValidateAdapter(adapter);
  foreach(int unsupported in new[]{1,2,3,4,5,6,8}){adapter["apiVersion"]=unsupported;Reject(()=>BootstrapCore.ValidateAdapter(adapter));}adapter["apiVersion"]=7;BootstrapCore.ValidateAdapter(adapter);
  string longRoot=Path.Combine(root,new String('a',120),new String('b',120));Directory.CreateDirectory(longRoot);File.WriteAllText(Path.Combine(longRoot,"long-path.txt"),"ok");
  foreach(string relative in new[]{"../escape","/absolute","C:/absolute","a\\b","a/../b","a./b","a /b","a//b","a:stream"})Reject(()=>BootstrapCore.SafePath(root,relative));
  string good=Path.Combine(root,"good.msix"),output=Path.Combine(root,"decoded");Package(good,adapter,"app/resources/node_modules/%40oai/browser-desktop/index.js",Convert.ToString(adapter["codexVersion"]));BootstrapCore.ExtractApp(good,output,adapter,token);
  if(!File.Exists(Path.Combine(output,"app/resources/node_modules/@oai/browser-desktop/index.js")))throw new Exception("Missing decoded browser component");
  string bad=Path.Combine(root,"bad.msix");Package(bad,adapter,"app/%2e%2e/escape","26.1016.8622.0");Reject(()=>BootstrapCore.ExtractApp(bad,Path.Combine(root,"bad"),adapter,token));
  string wrong=Path.Combine(root,"wrong.msix");Package(wrong,adapter,"app/resource","26.9999.1.0");Reject(()=>BootstrapCore.ExtractApp(wrong,Path.Combine(root,"wrong"),adapter,token));
  string dup=Path.Combine(root,"duplicate.msix");Package(dup,adapter,"app/resources/%40oai/file","26.1016.8622.0");using(var zip=ZipFile.Open(dup,ZipArchiveMode.Update))Put(zip,"app/resources/@oai/file","duplicate");Reject(()=>BootstrapCore.ExtractApp(dup,Path.Combine(root,"duplicate"),adapter,token));
  string leaf=Path.Combine(root,"file");File.WriteAllText(leaf,"good");var entry=new Dictionary<string,object>{{"path","file"},{"sha256",BootstrapCore.Hash(leaf)}};var manifest=new Dictionary<string,object>{{"files",new[]{entry}}};BootstrapCore.VerifyFiles(root,manifest,token);File.WriteAllText(leaf,"corrupt");Reject(()=>BootstrapCore.VerifyFiles(root,manifest,token));
   var first=new Dictionary<string,object>{{"path","b"},{"bytes",2L},{"sha256","b".PadLeft(64,'b')}};var second=new Dictionary<string,object>{{"path","a"},{"bytes",1L},{"sha256","a".PadLeft(64,'a')}};var digestOne=new Dictionary<string,object>{{"files",new[]{first,second}}};var firstCopy=new Dictionary<string,object>(first);var secondCopy=new Dictionary<string,object>(second);var digestTwo=new Dictionary<string,object>{{"files",new[]{secondCopy,firstCopy}}};if(BootstrapCore.PayloadDigest(digestOne)!=BootstrapCore.PayloadDigest(digestTwo)){throw new Exception("Payload digest ordering is unstable");}first["sha256"]="c".PadLeft(64,'c');if(BootstrapCore.PayloadDigest(digestOne)==BootstrapCore.PayloadDigest(digestTwo)){throw new Exception("Payload digest ignores content changes");}
  adapter["downloadUrl"]="https://example.com/client.msix";Reject(()=>BootstrapCore.ValidateAdapter(adapter));
  string clients=Path.Combine(root,"clients"),keep=Path.Combine(clients,"Codex-Forge-current"),old=Path.Combine(clients,"Codex-Forge-old"),unmanaged=Path.Combine(clients,"Codex-Forge-unmanaged");Directory.CreateDirectory(keep);Directory.CreateDirectory(old);Directory.CreateDirectory(unmanaged);File.WriteAllText(Path.Combine(keep,"forge-install.json"),"{\"product\":\"Codex Forge\",\"fullInstallation\":true,\"sourceMSIXVersion\":\"26.1021.2667.0\"}");File.WriteAllText(Path.Combine(old,"forge-install.json"),"{\"product\":\"Codex Forge\",\"fullInstallation\":true,\"sourceMSIXVersion\":\"26.1016.8622.0\"}");File.WriteAllText(Path.Combine(unmanaged,"forge-install.json"),"{\"product\":\"Other\"}");string cache=Path.Combine(root,".cache");Directory.CreateDirectory(cache);File.WriteAllText(Path.Combine(cache,"Codex-26.1016.8622.0-x64.msix"),"old");File.WriteAllText(Path.Combine(cache,"Codex-26.1021.2667.0-x64.msix"),"current");if(BootstrapCore.CleanupOldClients(root,"clients/Codex-Forge-current","26.1021.2667.0")!=2||Directory.Exists(old)||!Directory.Exists(unmanaged)||File.Exists(Path.Combine(cache,"Codex-26.1016.8622.0-x64.msix"))||!File.Exists(Path.Combine(cache,"Codex-26.1021.2667.0-x64.msix")))throw new Exception("Old client cleanup failed");
  Console.WriteLine("BOOTSTRAP_CORE_PASS");return 0;
 }catch(Exception error){Console.Error.WriteLine(error);return 1;}}
}
