"""Windows diagnostic: compare bounded raw-frame pipe capacity on real media."""
import argparse
import ctypes
from ctypes import wintypes
import json
import msvcrt
import os
import subprocess
import time
from pathlib import Path

parser=argparse.ArgumentParser();parser.add_argument('source');parser.add_argument('--ffmpeg',required=True);parser.add_argument('--output',required=True);args=parser.parse_args()
kernel=ctypes.WinDLL('kernel32',use_last_error=True)
kernel.CreatePipe.argtypes=[ctypes.POINTER(wintypes.HANDLE),ctypes.POINTER(wintypes.HANDLE),ctypes.c_void_p,wintypes.DWORD]
kernel.PeekNamedPipe.argtypes=[wintypes.HANDLE,ctypes.c_void_p,wintypes.DWORD,ctypes.c_void_p,ctypes.POINTER(wintypes.DWORD),ctypes.c_void_p]
kernel.ReadFile.argtypes=[wintypes.HANDLE,ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(wintypes.DWORD),ctypes.c_void_p]
kernel.CloseHandle.argtypes=[wintypes.HANDLE]
results=[]
for capacity in [0,1024*1024]:
 read,write=wintypes.HANDLE(),wintypes.HANDLE()
 if not kernel.CreatePipe(ctypes.byref(read),ctypes.byref(write),None,capacity):raise ctypes.WinError(ctypes.get_last_error())
 writer=os.fdopen(msvcrt.open_osfhandle(write.value,os.O_WRONLY),'wb',buffering=0)
 began=time.perf_counter();frame_bytes=640*360*3;buffer=ctypes.create_string_buffer(frame_bytes);total=empty=0
 try:
  child=subprocess.Popen([args.ffmpeg,'-hide_banner','-nostdin','-v','error','-threads','2','-filter_threads','1','-i',args.source,'-an','-vf','setpts=PTS-STARTPTS,fps=30,scale=640:360','-frames:v','15','-pix_fmt','bgr24','-f','rawvideo','pipe:1'],stdout=writer,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
  writer.close()
  while time.perf_counter()-began<30:
   available=wintypes.DWORD();kernel.PeekNamedPipe(read,None,0,None,ctypes.byref(available),None)
   if available.value:
    count=wintypes.DWORD();n=min(available.value,frame_bytes-total%frame_bytes)
    if not kernel.ReadFile(read,buffer,n,ctypes.byref(count),None):break
    total+=count.value
   elif child.poll() is not None:break
   else:empty+=1;time.sleep(.001)
  if child.poll() is None:child.kill()
  child.wait(timeout=5)
  results.append({'pipeBytes':capacity,'seconds':time.perf_counter()-began,'bytes':total,'frames':total/frame_bytes,'emptyWaits':empty,'exit':child.returncode,'error':child.stderr.read().decode(errors='replace')[:400]})
 finally:
  writer.close();kernel.CloseHandle(read)
Path(args.output).write_text(json.dumps(results,indent=2),encoding='utf-8');print(json.dumps(results))
