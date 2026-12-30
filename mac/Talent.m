#include <Python.h>
#import <Cocoa/Cocoa.h>
static BOOL loadFlow(void) {
    PyConfig config;
    PyConfig_InitIsolatedConfig(&config);
    config.write_bytecode=0;
    config.install_signal_handlers=0;
    config.site_import=0;
    config.use_environment=0;
    PyStatus s=PyConfig_SetString(&config,&config.home,L"/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/3.9");
    if(!PyStatus_Exception(s))s=Py_InitializeFromConfig(&config);
    PyConfig_Clear(&config);
    if(PyStatus_Exception(s))return NO;
    NSString *p=[NSBundle.mainBundle pathForResource:@"workflow" ofType:@"py"];
    if (!p) return NO;
    FILE *f=fopen(p.fileSystemRepresentation,"rb");
    return f && PyRun_SimpleFileEx(f,p.fileSystemRepresentation,1)==0;
}
static NSString *call(const char *name,NSString *param){
    PyObject *fn=PyObject_GetAttrString(PyImport_AddModule("__main__"),name);
    PyObject *res=fn?(param?PyObject_CallFunction(fn,"s",param.UTF8String):PyObject_CallObject(fn,NULL)):NULL;
    const char *x=res?PyUnicode_AsUTF8(res):NULL;
    NSString *text=x?[NSString stringWithUTF8String:x]:@"error|Сбой подключения. Подключитесь заново.";
    Py_XDECREF(res);Py_XDECREF(fn);PyErr_Clear();
    return text;
}
@interface Talent:NSObject<NSApplicationDelegate>
@property(strong) NSWindow *win;
@property(strong) NSSecureTextField *secret;
@property(strong) NSTextField *title,*detail,*label;
@property(strong) NSButton *act;
@property(strong) NSString *code;
@property(strong) NSCondition *gate;
@property(strong) NSString *input;
@property(strong) id activity;
@end
@implementation Talent
-(NSTextField *)line:(NSString*)str y:(int)y size:(int)size height:(int)h bold:(BOOL)b {
    NSTextField *l=[NSTextField wrappingLabelWithString:str];
    l.frame=NSMakeRect(30,y,430,h);
    l.font=[NSFont systemFontOfSize:size weight:b?NSFontWeightSemibold:NSFontWeightRegular];
    l.textColor=b?NSColor.labelColor:NSColor.secondaryLabelColor;
    [self.win.contentView addSubview:l];return l;
}
-(void)applicationDidFinishLaunching:(NSNotification *)n {
    self.gate=[NSCondition new];
    NSMenu *bar=[NSMenu new]; NSMenu *m=[NSMenu new]; NSMenu *e=[NSMenu new];
    [[bar addItemWithTitle:@"DAB Talent" action:nil keyEquivalent:@""]setSubmenu:m];
    [m addItemWithTitle:@"Скопировать команду входа" action:@selector(copyLogin:) keyEquivalent:@""].target=self;
    [m addItemWithTitle:@"Завершить DAB Talent" action:@selector(terminate:) keyEquivalent:@"q"];
    [[bar addItemWithTitle:@"Правка" action:nil keyEquivalent:@""]setSubmenu:e];
    [e addItemWithTitle:@"Вставить" action:@selector(paste:) keyEquivalent:@"v"];
    [e addItemWithTitle:@"Выбрать всё" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSApp.mainMenu=bar;
    self.win=[[NSWindow alloc]initWithContentRect:NSMakeRect(0,0,490,325) styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable backing:NSBackingStoreBuffered defer:NO];
    self.win.title=@"DAB Talent";self.win.releasedWhenClosed=NO;
    self.label=[self line:@"DAB TALENT     /     ПОДБОР МАРКЕТОЛОГОВ" y:278 size:12 height:20 bold:YES];
    self.label.textColor=NSColor.systemBlueColor;
    self.title=[self line:@"@DABTalentBot" y:226 size:28 height:40 bold:YES];
    self.detail=[self line:@"Вставьте последний токен бота из BotFather. Ключ используется только для подключения к Telegram и не записывается в файл." y:155 size:14 height:66 bold:NO];
    self.secret=[[NSSecureTextField alloc]initWithFrame:NSMakeRect(30,131,430,27)];
    self.secret.placeholderString=@"Токен из BotFather";
    self.secret.controlSize=NSControlSizeLarge;
    [self.win.contentView addSubview:self.secret];
    self.act=[NSButton buttonWithTitle:@"Подключить бота" target:self action:@selector(start:)];
    self.act.controlSize=NSControlSizeLarge;self.act.bezelStyle=NSBezelStyleRounded;
    self.act.frame=NSMakeRect(24,73,442,42);self.act.keyEquivalent=@"\r";
    [self.win.contentView addSubview:self.act];
    NSButton *ai=[NSButton buttonWithTitle:@"Настроить ChatGPT" target:self action:@selector(settings:)];
    ai.frame=NSMakeRect(24,39,442,32);
    [self.win.contentView addSubview:ai];
    [self line:@"При выходе бот остановится. Анкеты сохранятся на Mac." y:10 size:12 height:22 bold:NO];
    [self.win center];[self.win makeKeyAndOrderFront:nil];[self.win makeFirstResponder:self.secret];
    [NSApp activateIgnoringOtherApps:YES];
    [NSThread detachNewThreadSelector:@selector(worker) toTarget:self withObject:nil];
}
-(BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)a{return YES;}
-(void)settings:(NSButton*)sender{
    sender.enabled=NO;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
        NSTask *task=[NSTask new];
        NSString *node=[[NSFileManager defaultManager] isExecutableFileAtPath:@"/usr/local/bin/node"]?@"/usr/local/bin/node":@"/opt/homebrew/bin/node";
        task.executableURL=[NSURL fileURLWithPath:node];
        task.arguments=@[[NSBundle.mainBundle pathForResource:@"chatgpt" ofType:@"mjs"],@"setup"];
        task.environment=@{@"HOME":NSHomeDirectory(),@"PATH":@"/usr/bin:/bin"};
        NSPipe *pipe=[NSPipe pipe];task.standardOutput=pipe;
        NSString *url=nil;
        if([task launchAndReturnError:NULL]){
            NSString *line=[[NSString alloc]initWithData:pipe.fileHandleForReading.availableData encoding:NSUTF8StringEncoding];
            url=[line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        }
        dispatch_async(dispatch_get_main_queue(),^{
            sender.enabled=YES;
            if([url hasPrefix:@"http://127.0.0.1:"] && [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:url]])return;
            NSAlert *alert=[NSAlert new];alert.messageText=@"Настройки ChatGPT недоступны";
            alert.informativeText=@"Проверь установку Node.js 22 и права на папку DAB Talent.";
            [alert beginSheetModalForWindow:self.win completionHandler:nil];
        });
    });
}
-(void)copyLogin:(id)sender{
    if(!self.code.length)return;
    NSPasteboard *board=NSPasteboard.generalPasteboard;
    [board clearContents];[board setString:[@"/start " stringByAppendingString:self.code] forType:NSPasteboardTypeString];
    self.detail.stringValue=@"Вставьте команду в личный чат с @DABTalentBot от @bood_project. Не пересылайте её другим пользователям.";
}
-(void)start:(id)sender{
    if (self.secret.hidden) {
        NSString *url=@"tg://resolve?domain=DABTalentBot";
        if(self.code.length) url=[url stringByAppendingFormat:@"&start=%@",self.code];
        [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:url]];return;
    }
    if(!self.secret.stringValue.length)return;
    self.act.enabled=NO;self.act.title=@"Подключение…"; self.secret.hidden=YES;
    self.detail.stringValue=@"Проверяю связь с @DABTalentBot и доступ к сообщениям.";
    self.activity=[NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Приём сообщений DAB Talent"];
    [self.gate lock];self.input=self.secret.stringValue;self.secret.stringValue=@"";
    [self.gate signal];[self.gate unlock];
}
-(void)render:(NSString*)line{
    NSArray *parts=[line componentsSeparatedByString:@"|"];
    NSString *mode=parts.firstObject,*body=parts.lastObject;
    self.code=nil;
    self.act.enabled=YES;self.act.title=@"Открыть @DABTalentBot";
    self.detail.stringValue=body;
    if([mode isEqual:@"login"]){
        self.title.stringValue=@"Бот на связи";
        self.detail.stringValue=@"Откройте бота с аккаунта @bood_project и нажмите «Старт». В меню бота откройте «Ссылка для кандидатов».";
        self.code=body;self.act.title=@"Войти как руководитель в Telegram";
    }else if([mode isEqual:@"error"]){
        self.title.stringValue=@"Бот не подключён"; self.secret.hidden=NO;
        self.act.title=@"Подключить бота";[self.win makeFirstResponder:self.secret];
        if(self.activity){[NSProcessInfo.processInfo endActivity:self.activity];self.activity=nil;}
    }else if([mode isEqual:@"wait"]){
        self.title.stringValue=@"Проверка связи"; self.act.enabled=NO;
    }else self.title.stringValue=[mode isEqual:@"pair"]?@"Бот на связи":@"Ждём кандидата";
}
-(void)worker {
    @autoreleasepool {
        if(!loadFlow()){
            dispatch_async(dispatch_get_main_queue(),^{self.detail.stringValue=@"Не удалось загрузить модуль бота.";self.act.enabled=NO;});
            return;
        }
        for(;;) {
            @autoreleasepool{
                [self.gate lock];while(!self.input)[self.gate wait];
                call("connect",self.input);self.input=nil;[self.gate unlock];
            }
            NSString *last=nil;
            for(;;) @autoreleasepool{
                NSString *status=call("tick",nil);
                if(![status isEqual:last]){
                    dispatch_async(dispatch_get_main_queue(),^{[self render:status];});
                    last=status;
                }
                if([status hasPrefix:@"error|"])break;
            }
        }
    }
}
@end
int main(int argc,char**argv) {
    @autoreleasepool{
        if(argc==2 && !strcmp(argv[1],"--self-test"))return loadFlow()&&[call("check_local",nil) isEqual:@"ok"]?0:1;
        NSApplication *app=NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        Talent *delegate=[Talent new];app.delegate=delegate;[app run];(void)delegate;
    }
    return 0;
}
