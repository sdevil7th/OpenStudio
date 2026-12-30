package org.openstudio.recorder;

public final class CloudPolicyTest {
    private static final String AUTH = "auth.openstudio.org.in";
    private static final String DRIVE = "www.googleapis.com";
    private static final String LOGIN = "https://" + AUTH + "/connect/01234567890123456789012345678901234567890-_";

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }

    private static boolean fetch(String host, String method, String path) {
        return CloudPolicy.fetch(false,"https",host,method,path,null,true);
    }

    public static void main(String[] args) {
        check(CloudPolicy.externalLogin(LOGIN,true,true,false,"GET"));
        check(!CloudPolicy.externalLogin(LOGIN,true,false,false,"GET"));
        check(!CloudPolicy.externalLogin(LOGIN,true,true,true,"GET"));
        check(!CloudPolicy.externalLogin(LOGIN,false,true,false,"GET"));
        check(!CloudPolicy.externalLogin(LOGIN,true,true,false,"POST"));
        for (String url : new String[]{null, "", LOGIN+"A", LOGIN+"?next=bad", LOGIN+"#test",
                LOGIN.substring(0,LOGIN.length()-1), LOGIN.replace("https","http"), LOGIN.replace("_","%5F"),
                LOGIN.replace(AUTH,AUTH+"@invalid.example"), LOGIN.replace(AUTH,AUTH+".example"),
                LOGIN.replace(AUTH,AUTH+":1234"), "intent://invalid.example", "file:///tmp/index.html"}) {
            check(!CloudPolicy.externalLogin(url,true,true,false,"GET"));
        }
        for (String host : new String[]{AUTH, DRIVE, "huggingface.co", "cas-server.xethub.hf.co",
                "cas-bridge.xethub.hf.co", "transfer.xethub.hf.co", "us.aws.cdn.hf.co",
                "us.gcp.cdn.hf.co", "cdn-lfs-us-1.hf.co"}) {
            String path = host.equals(AUTH) ? "/v1/start" : "/drive/v3/files";
            check(CloudPolicy.CSP.contains(" https://"+host));
            check(fetch(host,"POST",path));
            check(fetch(host,"OPTIONS",path));
            check(!CloudPolicy.fetch(true,"https",host,"POST",path,null,true));
            check(!CloudPolicy.fetch(false,"http",host,"POST",path,null,true));
            check(!fetch(host,"DELETE",path));
            check(!fetch(host,"PATCH",path));
            check(!fetch(host,"POST",null));
            check(!fetch(host+".example","POST",path));
            check(!fetch(host+":8443","POST",path));
            check(!fetch("user@"+host,"POST",path));
            check(!fetch("evil."+host,"POST",path));
        }
        check(fetch(DRIVE,"GET","/drive/v3/about"));
        check(fetch(DRIVE,"GET","/drive/v3/files/generateIds"));
        check(fetch(DRIVE,"GET","/drive/v3/files/abc_123"));
        check(fetch(DRIVE,"POST","/upload/drive/v3/files"));
        check(!fetch(DRIVE,"GET","/drive/v3/files/item/permissions"));
        check(!fetch(DRIVE,"POST","/upload/drive/v3/files/abc_123"));
        check(!fetch(DRIVE,"GET","/other/service"));
        check(!fetch(AUTH,"GET","/connect/abc"));
        check(!fetch(AUTH,"POST","/v1/other"));
        check(fetch(AUTH,"POST","/v1/token"));
        for (String method : new String[]{"POST","OPTIONS"}) {
            check(fetch(AUTH,method,"/v1/android"));
            check(CloudPolicy.fetch(false,"https",AUTH,method,"/v1/token",null,false));
            for (String endpoint : new String[]{"start","android","disconnect"}) {
                check(!CloudPolicy.fetch(false,"https",AUTH,method,"/v1/"+endpoint,null,false));
                check(!CloudPolicy.fetch(false,"https",AUTH,method,"/v1/"+endpoint,"extra=1",true));
            }
        }
        check(!fetch(AUTH,"GET","/v1/android"));
        check(!fetch(AUTH,"POST","/v1/android/extra"));
        String query = "fields=id%2CownedByMe%2Ctrashed%2Csize%2Csha256Checksum";
        String item = "/drive/v3/files/private_ID-3";
        for (boolean foreground : new boolean[]{false,true}) {
            check(CloudPolicy.fetch(false,"https",DRIVE,"OPTIONS",item,query,foreground));
            check(CloudPolicy.fetch(false,"https",DRIVE,"PATCH",item,query,foreground));
            check(!CloudPolicy.fetch(false,"https",DRIVE,"DELETE",item,query,foreground));
            check(!CloudPolicy.fetch(true,"https",DRIVE,"PATCH",item,query,foreground));
            check(!CloudPolicy.fetch(false,"https",DRIVE,"PATCH",item,query+"&extra=1",foreground));
            for (String blocked : new String[]{"/drive/v3/files","/drive/v3/files/generateIds",
                    item+"/permissions",item+"%2Fabc","/upload"+item,item+"0".repeat(190)}) {
                check(!CloudPolicy.fetch(false,"https",DRIVE,"PATCH",blocked,query,foreground));
            }
        }
        check(fetch(AUTH,"POST","/v1/disconnect"));
        check(!fetch(null,"GET","/"));
        check(!fetch("appassets.androidplatform.net","GET","/selected.wav"));
        check(args.length == 1 && CloudPolicy.CSP.contains(args[0]));
        check(CloudPolicy.CSP.contains("script-src 'self' 'wasm-unsafe-eval';"));
        check(CloudPolicy.CSP.contains("worker-src 'self';"));
        check(CloudPolicy.CSP.contains("frame-src 'none';"));
        check(!CloudPolicy.CSP.contains("*"));
        System.out.println("PASS cloud destinations, local script boundary and external sign-in gestures");
    }
}
