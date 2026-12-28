---
title: "关于CentOS 7 / 6.5的安装记录"
slug: "guan-yu-centos-7-65-de-an-zhuang-ji-lu"
date: 2020-01-13
tags: ["学习", "Linux"]
draft: false
cover:
  image: "https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444397065_guan-yu-centos-7-65-de-an-zhuang-ji-lu.jpeg"
  alt: "关于CentOS 7 / 6.5的安装记录"
  relative: false
  hiddenInList: false
  hiddenInSingle: false
---

**这是Kevin的计算机学习博客记录**

进行虚拟机安装的环境为：  
*·Windows 10 专业版  
·VMware Workstation Pro 15.5正式版  
·ISO镜像文件来自学长的分享亦或者来自于网络*

## 首先是Centos 7的安装

1.准备好ISO镜像文件  
因为提前下载完成，所以这里我把CentOS 7/6.5的ISO都保存到本地了。  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444134710_1578930609985.png)  
2.来到VMware Workstation Pro 15.5的主页面并新建虚拟机  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444143557_1578930729770.png)  
3.选择自定义类型的配置方式  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444142809_1578930787974.png)  
4.使用VMware Workstation Pro 15.X 的硬件兼容性，以确保在Windwos 10系统下获得最佳兼容  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444143970_1578930970000.png)  
5.我们先不需要在这里选择安装，“让子弹再飞一会儿”  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444140623_1578931100735.png)  
6.我们因为是安装的CentOS 7，所以需要勾选Linux系统下的CentOS 7子类  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444144588_1578931198697.png)  
按照提示勾选即可  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444147065_1578931211043.png)  
7.命名并设置好根目录  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444150015_1578931355885.png)  
8.在这里可以设置CPU核心数，数值越大性能越好  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444146278_1578931465507.png)  
9.设置虚拟机内存，一般设置为2-4G，以电脑的内存条内存多大为参考  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444150240_1578931534659.png)  
10.网络类型设置里，我们一般都会使用NAT类型，NAT类型与原系统分享使用外网IP地址，不需要过多设置  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444144880_1578931667459.png)

---

**11.I/O控制器类型以及虚拟磁盘类型都使用软件推荐的类型即可，这里两个直接下一步**

---

12.磁盘选择创建新的虚拟磁盘  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444149858_1578931771820.png)  
13.在这里设置磁盘大小，一般情况下40G足够使用  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444150557_1578932062487.png)  
14.确认好后便可以完成（我这里主要做演示，最终配置可以自行在过程中设置）  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444150754_1578932132334.png)  
15.在编辑虚拟机设置当中  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444151448_1578932272763.png)  
找到CD/DVD子类中勾选使用ISO镜像文件，并在本地目录下浏览找到准备好的ISO镜像文件  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444155902_1578932333472.png)  
16.此时就可以开启虚拟机了！  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444151826_1578932481089.png)  
按空格开始安装  
17.在语言选择界面，下拉找到中文  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444160773_1578932552043.png)  
18.在安装信息摘要里，我们主要是：

·软件选择

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444160842_1578932628275.png)  
**进入软件选择，我们分别勾选GNOME桌面和其子项目栏里的GNOME软件**

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444547495_1578932737901.png)

·安装位置

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444160060_1578932849443.png)

**进入安装位置，确认为自己在虚拟机设置时设置好的虚拟磁盘**

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444555819_1578932927853.png)

·网络和主机名

在这里只需要打开网络即可

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444554131_1578932998560.png)

19.开始安装！

在安装时可以把root密码设置好，也把用户新建好

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444567762_1578933097309.png)

---

![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444193668_1578933145329.png)

20.至此，我们的CentOS 7就安装完成啦~~

##然后是CentOS 6.5的安装  
1.因为在VMware Workstation Pro 15.5的设置过程大同小异，只是在系统选择那里需要留意选择CentOS 6即可

2.我们直接进入系统的安装吧！  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444198654_1578933575101.png)

3.在这里，我们选择skip  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444196350_1578933646865.png)

**紧接着再选择OK**

4.开始啦！  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444199553_1578933728738.png)

5.选择好语言和美式键盘  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444201138_1578933777478.png)

6.选择基本存储设备  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444204389_1578933852660.png)

7.这里选择忽略数据  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444206620_1578933913713.png)

8.一路下一步，来到根（root）密码设置界面，填写好密码即可  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444205577_1578934129465.png)

9.这里选择替换现有Linux系统安装  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444211217_1578934269729.png)

10.这里选择将修改写入磁盘  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444208774_1578934310089.png)

11.接下来确保两个画红圈的是否勾选成功  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444214766_1578934374942.png)

12.和上面的一样，确保两个红圈中是否勾选成功  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444211838_1578934434460.png)

13.接下来就开始正式安装了  
![](https://cloudflare-imgbed-dxo.pages.dev/file/blog/1798444208823_1578934484786.png)

## 至此，CentOS 7 / 6.5均已完成
