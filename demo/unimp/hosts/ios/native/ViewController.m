#import "ViewController.h"
#import "GIOUniMPDemoHost.h"

@interface ViewController ()
@property (nonatomic, strong) UILabel *status;
@property (nonatomic) BOOL ready;
@property (nonatomic) BOOL identityWrite;
@property (nonatomic) BOOL collecting;
@property (nonatomic, copy) NSArray<NSArray *> *actions;
@end

@implementation ViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.title = @"原生 iOS UniMP 宿主";
    self.view.backgroundColor = UIColor.systemBackgroundColor;
    self.actions = @[
        @[@"init", @"初始化宿主"],
        @[@"install", @"安装或更新共享 .wgt"],
        @[@"open", @"打开客体"],
        @[@"open-hide", @"打开并在 8 秒后隐藏"],
        @[@"show", @"恢复已打开的客体"],
        @[@"open-close", @"打开并在 15 秒后关闭"],
        @[@"close", @"宿主发起关闭"],
        @[@"track", @"记录宿主事件"],
        @[@"host-login", @"设置宿主测试身份", @YES],
        @[@"host-login", @"清除宿主测试身份", @NO],
        @[@"identity", @"切换客体身份写入"],
        @[@"collect", @"切换采集授权"],
        @[@"flush", @"触发上传"],
        @[@"status", @"读取身份和会话"]
    ];
    UIScrollView *scroll = [UIScrollView new];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:scroll];
    UIStackView *stack = [UIStackView new];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.alignment = UIStackViewAlignmentLeading;
    stack.spacing = 6;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [scroll addSubview:stack];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [scroll.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [stack.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor constant:12],
        [stack.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor constant:-12],
        [stack.leadingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.leadingAnchor constant:14],
        [stack.trailingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.trailingAnchor constant:-14],
        [stack.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor constant:-28]
    ]];
    self.status = [UILabel new];
    self.status.numberOfLines = 0;
    self.status.font = [UIFont preferredFontForTextStyle:UIFontTextStyleFootnote];
    [stack addArrangedSubview:self.status];
    for (NSUInteger index = 0; index < self.actions.count; index++) {
        UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
        [button setTitle:self.actions[index][1] forState:UIControlStateNormal];
        button.tag = index;
        [button addTarget:self action:@selector(buttonTapped:) forControlEvents:UIControlEventTouchUpInside];
        [stack addArrangedSubview:button];
    }
    [self control:@"init" options:@{}];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (self.ready) [self control:@"status" options:@{}];
}

- (void)buttonTapped:(UIButton *)sender {
    NSArray *action = self.actions[sender.tag];
    NSString *operation = action.firstObject;
    NSNumber *enabled = action.count == 3 ? action[2] : nil;
    if ([operation isEqualToString:@"identity"]) enabled = @(!self.identityWrite);
    if ([operation isEqualToString:@"collect"]) enabled = @(!self.collecting);
    [self control:operation options:(enabled ? @{@"enabled": enabled} : @{})];
}

- (void)control:(NSString *)operation options:(NSDictionary *)options {
    [[GIOUniMPDemoHost sharedHost] control:operation options:options reply:^(NSDictionary *reply) {
        self.ready = [reply[@"ready"] boolValue];
        self.identityWrite = [reply[@"identityWrite"] boolValue];
        self.collecting = [reply[@"collect"] boolValue];
        NSData *json = [NSJSONSerialization dataWithJSONObject:reply options:NSJSONWritingSortedKeys error:NULL];
        self.status.text = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    }];
}

@end
